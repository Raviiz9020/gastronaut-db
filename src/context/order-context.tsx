

'use client';

import type {
  Order, OrderStatus, CartItem, Customer, Vendor, PaymentMethod, DeliveryOption, DeliveryBoy, MenuItem, DeliveryConfig
} from '@/types';
import React, {
  createContext, useContext, useState, ReactNode, useEffect, useCallback, Dispatch, SetStateAction, useMemo, useRef
} from 'react';
import { useVendor } from './vendor-context';
import { useCustomer } from './customer-context';
import { useToast } from '@/hooks/use-toast';
import { auth, db, functionsAsiaSouth1 } from '@/lib/firebase';
import {
  collection, onSnapshot, addDoc, updateDoc, doc, setDoc, query, where,
  writeBatch, getDocs, DocumentData, QuerySnapshot, runTransaction, getDoc, increment, deleteDoc, FieldValue
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { onAuthStateChanged, signInAnonymously } from 'firebase/auth';
import { sendOrderEmail } from '@/ai/flows/send-order-email';
import { sendCustomerInvoice } from '@/ai/flows/send-customer-invoice';
import { sendCancellationEmail } from '@/ai/flows/send-cancellation-email';
import { sendOrderModifiedEmail } from '@/ai/flows/send-order-modified-email';
import { ensureAuthUser } from '@/lib/ensureAuth';
import { sendTelegramNotification } from '@/ai/flows/send-telegram-notification';
import { calculateDistanceInKm } from '@/lib/location-utils';
import { getOrderNotes } from '@/lib/utils';

interface OrderContextType {
  orders: Order[];
  setOrders: Dispatch<SetStateAction<Order[]>>;
  loadUserOrders: (username: string, userType: 'customer' | 'vendor') => (() => void) | undefined;
  addOrder: (args: {
    cartItems: CartItem[];
    customer: Partial<Customer>;
    allVendors: Vendor[];
    paymentMethod: PaymentMethod;
    deliveryOptions?: Record<string, DeliveryOption>; // Optional now
    tableId?: string;
    customNotes?: Record<string, string>;
    locationVerified?: boolean;
    locationReason?: string;
    locationDistanceMeters?: number;
    orderRound?: number;
    tableSessionId?: string;
    paymentDetails?: {
      razorpay_order_id?: string;
      razorpay_payment_id?: string;
      razorpay_signature?: string;
      status?: string;
      gatewayFee?: number;
    };
    redemption?: {
      canRedeem: boolean;
      pointsToRedeem: number;
      discountAmount: number;
    }
  }) => Promise<string[]>;
  toggleItemServed: (orderId: string, itemCartItemId: string, served: boolean) => Promise<void>;
  markRoundServed: (orderId: string, roundNumber: number) => Promise<void>;
  transferOrderTable: (orderIds: string | string[], newTableId: string) => Promise<void>;
  updateOrderStatus: (orderId: string, status: OrderStatus, reason?: string) => Promise<void>;
  updateOrderItems: (orderId: string, newItems: CartItem[], customNotes?: string) => Promise<void>;
  addRoundToOrder: (orderId: string, newItems: CartItem[], customNotes?: string) => Promise<void>;
  assignDeliveryBoyToOrder: (orderId: string, deliveryBoyId: string, deliveryTeam: DeliveryBoy[]) => Promise<void>;
  addRatingToOrderItem: (orderId: string, itemIndex: number, rating: number, feedback?: string) => Promise<void>;
  addRatingToVendor: (orderId: string, rating: number, feedback?: string) => Promise<void>;
  addResponseToOrderItem: (orderId: string, cartItemId: string, response: string, itemName: string) => Promise<void>;
  fetchAllOrders: () => Promise<Order[]>;
  removeOrder: (orderId: string) => Promise<void>;
  bulkDeleteCancelledOrdersForVendor: (vendorUsername: string) => Promise<void>;
}

const OrderContext = createContext<OrderContextType | undefined>(undefined);

const cleanOrderItem = (item: any, defaultRound: number = 1) => {
  const itemId = item.id || item.menuItemId || '';
  const customizationDetails = item.customizationDetails || {};

  // If it's already cleaned (i.e. has menuItemId and no customizationDetails), return with safe fallbacks.
  if (item.menuItemId && !item.customizationDetails) {
    return {
      menuItemId: item.menuItemId,
      name: item.name || '',
      price: typeof item.price === 'number' ? item.price : (item.finalPrice ?? 0),
      quantity: item.quantity ?? 1,
      image: item.image || '',
      shopName: item.shopName || '',
      vendorUsername: item.vendorUsername || '',
      cartItemId: item.cartItemId || item.menuItemId || `${Date.now()}`,
      customizations: item.customizations || [],
      served: item.served ?? false,
      servedAt: item.servedAt || null,
      round: item.round ?? defaultRound,
      selectedOptionsText: item.selectedOptionsText || '',
    };
  }

  const filteredCustomizations = (item.customizations || []).map((group: any) => {
    const selectedValue = customizationDetails[group.id];
    if (!selectedValue) return null;

    const selectedIds = Array.isArray(selectedValue) ? selectedValue : [selectedValue];
    const filteredOptions = (group.options || []).filter((opt: any) => selectedIds.includes(opt.id));

    if (filteredOptions.length === 0) return null;

    return {
      id: group.id || '',
      name: group.name || '',
      minSelect: group.minSelect ?? 0,
      options: filteredOptions.map((opt: any) => ({
        id: opt.id || '',
        name: opt.name || '',
        price: opt.price ?? 0,
        originalPrice: opt.originalPrice ?? null,
        isAvailable: opt.isAvailable ?? true,
        stock: opt.stock ?? null,
        type: group.type || 'SINGLE',
        priceModifier: opt.priceModifier ?? null
      }))
    };
  }).filter(Boolean);

  return {
    menuItemId: itemId,
    name: item.name || '',
    price: typeof item.price === 'number' ? item.price : (item.finalPrice ?? 0),
    quantity: item.quantity ?? 1,
    image: item.image || '',
    shopName: item.shopName || '',
    vendorUsername: item.vendorUsername || '',
    cartItemId: item.cartItemId || itemId || `${Date.now()}`,
    customizations: filteredCustomizations,
    served: item.served ?? false,
    servedAt: item.servedAt || null,
    round: item.round ?? defaultRound,
    selectedOptionsText: item.selectedOptionsText || '',
  };
};

export const OrderProvider = ({ children, setCurrentCustomer }: { children: ReactNode; setCurrentCustomer: Dispatch<SetStateAction<Customer | null>> }) => {
  const { toast } = useToast();
  const [orders, setOrders] = useState<Order[]>([]);
  const activeListenerUnsubscribeRef = useRef<() => void | null>(null);

  const loadUserOrders = useCallback((username: string, userType: 'customer' | 'vendor'): (() => void) | undefined => {
    if (activeListenerUnsubscribeRef.current) {
      activeListenerUnsubscribeRef.current();
    }
    setOrders([]);

    const userField = userType === 'customer' ? 'customerUsername' : 'vendorUsername';

    const q = query(collection(db, 'orders'), where(userField, '==', username));

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const userOrders = snapshot.docs.map(doc => {
        const data = doc.data();
        return {
          orderId: doc.id,
          ...data,
          customNotes: getOrderNotes(data.customNotes, data.vendorUsername),
        } as Order;
      });
      setOrders(userOrders);

    }, (error) => {
      console.error(`Error in real-time listener for ${userType} orders:`, error);
      toast({ title: 'Error', description: 'Could not sync all orders.', variant: 'destructive' });
    });

    activeListenerUnsubscribeRef.current = unsubscribe;
    return unsubscribe;

  }, [toast]);

  const addOrder: OrderContextType['addOrder'] = async ({
    cartItems, customer: cust, allVendors, paymentMethod, deliveryOptions, tableId, customNotes, locationVerified, locationReason, locationDistanceMeters, orderRound, tableSessionId, paymentDetails, redemption
  }) => {
    let user = auth.currentUser;
    const isDineInFlow = !!tableId;

    if (isDineInFlow && !user) {
      try {
        // Diner sits at table and self-orders: silently sign in anonymously.
        // Satisfies firestore.rules (request.resource.data.customerUsername == request.auth.uid)
        // without forcing diner through login forms or polluting CRM /customers collection.
        const anonCred = await signInAnonymously(auth);
        user = anonCred.user;
      } catch (authErr: any) {
        console.error('Silent anonymous auth for dine-in failed:', authErr);
        if (authErr?.code === 'auth/admin-restricted-operation' || authErr?.code === 'auth/operation-not-allowed') {
          throw new Error('Anonymous Authentication is not enabled in your Firebase Console. Please go to Firebase Console > Authentication > Sign-in method and enable "Anonymous" provider.');
        }
      }
    }

    if (!isDineInFlow && !cust?.username) {
      throw new Error("Customer details are required for this order type.");
    }

    const customerForOrder: Partial<Customer> = isDineInFlow
      ? {
          name: cust?.name || `Table ${tableId}`,
          contact: cust?.contact || '',
          address: `Table ${tableId} (Dine-In)`,
          latitude: cust?.latitude,
          longitude: cust?.longitude,
        }
      : cust;

    const customerUsername = isDineInFlow ? (user?.uid || cust?.username || 'guest') : cust!.username!;
    const newOrderIds: string[] = [];

    try {
      // Group items by resolved orderChannel, keeping all ONLINE_* vendors in one atomic call
      const itemsByChannel: Record<string, CartItem[]> = {};
      for (const item of cartItems) {
        const vUser = item.vendorUsername;
        const isPosTakeAway =
          !isDineInFlow &&
          paymentMethod === 'Pay at Counter' &&
          cust?.username &&
          (cust.username === vUser || cust.username.toLowerCase() === vUser.toLowerCase());
        const isPosDineIn =
          isDineInFlow &&
          paymentMethod === 'Pay at Counter' &&
          cust?.username &&
          (cust.username === vUser || cust.username.toLowerCase() === vUser.toLowerCase());

        let channel: string;
        if (isPosDineIn) {
          channel = 'POS_DINE_IN';
        } else if (isDineInFlow) {
          channel = 'QR_DINE_IN';
        } else if (isPosTakeAway) {
          channel = 'POS_TAKE_AWAY';
        } else {
          // Use a single ONLINE_DELIVERY/ONLINE_PICKUP batch with deliveryOptions map so mixed carts stay atomic
          const allSelfPickup = cartItems.every((ci) => deliveryOptions?.[ci.vendorUsername] === 'Self Pickup');
          channel = allSelfPickup ? 'ONLINE_PICKUP' : 'ONLINE_DELIVERY';
        }

        if (!itemsByChannel[channel]) itemsByChannel[channel] = [];
        itemsByChannel[channel].push(item);
      }

      const createOrderFn = httpsCallable<any, { success: boolean; orderIds: string[]; totalPrice: number }>(
        functionsAsiaSouth1,
        'createOrder'
      );

      const shouldRedeemPoints = Boolean(redemption?.canRedeem && redemption.pointsToRedeem > 0);
      const baseIdempKey =
        paymentDetails?.razorpay_order_id ||
        `ord_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;

      for (const [channel, channelItems] of Object.entries(itemsByChannel)) {
        const res = await createOrderFn({
          orderChannel: channel,
          deliveryOptions: deliveryOptions || {},
          items: channelItems.map((i) => ({
            menuItemId: i.id,
            id: i.id,
            vendorUsername: i.vendorUsername,
            quantity: i.quantity,
            customizationDetails: i.customizationDetails || {},
            cartItemId: i.cartItemId,
          })),
          paymentMethod,
          customerSnapshot: {
            name: customerForOrder.name || '',
            contact: customerForOrder.contact || '',
            address: customerForOrder.address || '',
            email: customerForOrder.email || '',
            latitude: customerForOrder.latitude ?? 0,
            longitude: customerForOrder.longitude ?? 0,
          },
          tableId: tableId ? String(tableId) : undefined,
          tableSessionId,
          locationVerified: locationVerified ?? false,
          locationReason,
          locationDistanceMeters,
          orderRound: orderRound || 1,
          customNotes: customNotes || {},
          redeemPoints: shouldRedeemPoints,
          paymentDetails,
          idempotencyKey: `${baseIdempKey}_${channel}`,
        });

        if (res.data?.orderIds?.length) {
          newOrderIds.push(...res.data.orderIds);
        }
      }

      if (redemption?.canRedeem && redemption.pointsToRedeem > 0 && cust?.username) {
        const vendorUsername = Object.keys(cartItems.reduce((acc, item) => ({ ...acc, [item.vendorUsername]: true }), {}))[0];
        setCurrentCustomer(prev => {
          if (!prev) return null;
          const newLockedPoints = { ...(prev.lockedPoints || {}), [vendorUsername]: (prev.lockedPoints?.[vendorUsername] || 0) + redemption.pointsToRedeem };
          return { ...prev, lockedPoints: newLockedPoints };
        });
      }

      const customerSnap = isDineInFlow ? null : await getDoc(doc(db, 'customers', cust!.username!));
      const customerForEmail = customerSnap?.exists() ? customerSnap.data() as Customer : null;

      for (const orderId of newOrderIds) {
        const orderSnap = await getDoc(doc(db, 'orders', orderId));
        if (orderSnap.exists()) {
          const newOrder = { orderId, ...orderSnap.data() } as Order;
          const vendorRef = doc(db, 'vendors', newOrder.vendorUsername);
          const vendorSnap = await getDoc(vendorRef);
          if (vendorSnap.exists()) {
            const vendorData = vendorSnap.data() as Vendor;
            if (vendorData.email && !isDineInFlow) {
              sendOrderEmail({ order: JSON.parse(JSON.stringify(newOrder)), vendor: JSON.parse(JSON.stringify(vendorData)) }).catch(console.error);
            }
            if (customerForEmail?.email) {
              sendCustomerInvoice({ order: JSON.parse(JSON.stringify(newOrder)), customer: JSON.parse(JSON.stringify(customerForEmail)) }).catch(console.error);
            }
            // Send Telegram notification - DISABLED as this is now handled by a Cloud Function
            /*
            sendTelegramNotification({
              orderId: newOrder.displayId || newOrder.orderId,
              vendorUsername: newOrder.vendorUsername,
              totalPrice: newOrder.totalPrice,
              customerName: newOrder.customer.name,
              items: newOrder.items,
              deliveryOption: newOrder.deliveryOption,
              customerAddress: newOrder.customer.address
            }).catch(console.error);
            */
          }
        }
      }
      return newOrderIds;

    } catch (e: any) {
      console.error('Error adding order:', e);
      toast({ title: 'Error', description: e.message || 'Failed to place order.', variant: 'destructive' });
      throw e; // re-throw to be caught in component
    }
  };

  const updateOrderStatus: OrderContextType['updateOrderStatus'] = async (orderId, status, reason) => {
    const orderRef = doc(db, 'orders', orderId);
    try {
      if (status === 'Cancelled') {
        // Use a transaction for cancellation to ensure atomicity
        await runTransaction(db, async (transaction) => {
          // --- ALL READS MUST GO FIRST ---
          const orderRef = doc(db, 'orders', orderId);
          const orderSnap = await transaction.get(orderRef);
          if (!orderSnap.exists()) {
            throw new Error("Order not found");
          }
          const order = orderSnap.data() as Order;

          const vendorRef = doc(db, 'vendors', order.vendorUsername);
          const vendorSnap = await transaction.get(vendorRef);
          // --- END OF READS ---

          // --- ALL WRITES GO AFTER READS ---
          // 1. Update order status and reason (stock restoration is handled server-side by onOrderCancelled)
          const updateData: any = { status };
          if (reason) {
            updateData.cancellationReason = reason;
          }
          transaction.update(orderRef, updateData);
          // --- END OF WRITES ---
        });

        // Post-transaction side-effects
        toast({ title: "Order Cancelled", description: "The order has been cancelled and stock restored." });
        const updatedOrderSnap = await getDoc(orderRef);
        if (updatedOrderSnap.exists()) {
          const orderForEmail = { orderId, ...updatedOrderSnap.data() } as Order;
          // Email logic...
          if (orderForEmail.deliveryOption === 'Dine-In') {
            const vendorSnap = await getDoc(doc(db, 'vendors', orderForEmail.vendorUsername));
            if (vendorSnap.exists() && vendorSnap.data().email) {
              const vendorData = vendorSnap.data() as Vendor;
              const dineInCustomerAsVendor = { ...orderForEmail.customer, email: vendorData.email };
              sendCancellationEmail({ order: JSON.parse(JSON.stringify({ ...orderForEmail, customer: dineInCustomerAsVendor })) }).catch(console.error);
            }
          } else if (orderForEmail.customer.email) {
            sendCancellationEmail({ order: JSON.parse(JSON.stringify(orderForEmail)) }).catch(console.error);
          }
        }

      } else {
        // For other status updates, a simple update is fine
        await updateDoc(orderRef, { status });

        // Handle email for delivery status (COD unlock is handled server-side by onOrderDeliveredUnlockCod)
        if (status === 'Delivered') {
          const orderSnap = await getDoc(orderRef);
          if (orderSnap.exists()) {
            const order = { orderId, ...orderSnap.data() } as Order;
            if (order.deliveryOption === 'Dine-In') {
              const vendorSnap = await getDoc(doc(db, 'vendors', order.vendorUsername));
              if (vendorSnap.exists() && vendorSnap.data().email) {
                const vendorData = vendorSnap.data() as Vendor;
                const dineInCustomerAsVendor = { ...order.customer, email: vendorData.email };
                sendCustomerInvoice({ order: JSON.parse(JSON.stringify(order)), customer: JSON.parse(JSON.stringify(dineInCustomerAsVendor)) }).catch(console.error);
              }
            }
          }
        }
      }

    } catch (e: any) {
      console.error('Error updating order status:', e);
      toast({ title: 'Error', description: e.message || 'Failed to update order status.', variant: 'destructive' });
    }
  };

  const updateOrderItems: OrderContextType['updateOrderItems'] = async (orderId, newItems, customNotes) => {
    try {
      const user = await ensureAuthUser();

      if (newItems.length === 0) {
        await updateOrderStatus(orderId, 'Cancelled', 'Customer cleared all items during grace window');
        toast({ title: "Order Cancelled", description: "The order was cancelled as all items were removed." });
        return;
      }

      await runTransaction(db, async (transaction) => {
        const orderRef = doc(db, 'orders', orderId);
        const orderSnap = await transaction.get(orderRef);

        if (!orderSnap.exists()) {
          throw new Error('Order does not exist!');
        }

        const orderData = orderSnap.data() as Order;
        const isOwnerVendor = orderData.vendorUsername === user.uid;
        const isCustomer = orderData.customerUsername === user.uid;

        if (!isOwnerVendor && !isCustomer) {
          throw new Error('You do not have permission to edit this order.');
        }

        if (isCustomer && !isOwnerVendor) {
          if (orderData.status !== 'Order Placed') {
            throw new Error('Order is already being prepared by the kitchen and cannot be modified directly.');
          }
          const elapsedSec = (Date.now() - new Date(orderData.createdAt).getTime()) / 1000;
          if (elapsedSec > 95) {
            throw new Error('The 90-second modification grace window has expired. Please ask your server.');
          }
        }

        const newTotalPrice = newItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);

        if (orderData.deliveryOption !== 'Dine-In' && orderData.deliveryOption !== 'Self Pickup') {
          const vendorRef = doc(db, 'vendors', orderData.vendorUsername);
          const vendorSnap = await transaction.get(vendorRef);
          if (vendorSnap.exists()) {
            const vendorData = vendorSnap.data() as Vendor;
            if (vendorData.minOrderAmount && newTotalPrice < vendorData.minOrderAmount) {
              throw new Error(`The new total (₹${newTotalPrice.toFixed(2)}) is below the minimum order amount of ₹${vendorData.minOrderAmount.toFixed(2)}.`);
            }
          }
        }

        const itemsWithCorrectVendor = newItems.map(item => {
          const cleaned = cleanOrderItem(item);
          return {
            ...cleaned,
            vendorUsername: orderData.vendorUsername,
            shopName: orderData.items[0]?.shopName || cleaned.shopName || ''
          };
        });

        const updatePayload: any = {
          items: itemsWithCorrectVendor,
          totalPrice: newTotalPrice,
          updatedAt: new Date().toISOString(),
        };

        if (customNotes !== undefined) {
          updatePayload.customNotes = customNotes;
        }

        transaction.update(orderRef, updatePayload);
      });

      if (newItems.length > 0) {
        const updatedOrderSnap = await getDoc(doc(db, 'orders', orderId));
        if (updatedOrderSnap.exists()) {
          const updatedOrder = { orderId, ...updatedOrderSnap.data() } as Order;

          if (updatedOrder.deliveryOption !== 'Dine-In') {
            const customerRef = doc(db, 'customers', updatedOrder.customerUsername);
            const customerSnap = await getDoc(customerRef);
            if (customerSnap.exists()) {
              const customerToEmail = customerSnap.data() as Customer;
              if (customerToEmail.email) {
                await sendOrderModifiedEmail({
                  order: JSON.parse(JSON.stringify(updatedOrder)),
                  customer: JSON.parse(JSON.stringify(customerToEmail)),
                });
              }
            }
          }
        }
        toast({ title: "Order Updated!", description: "The items for this order have been successfully updated." });
      }

    } catch (e: any) {
      console.error('Error updating order items:', e);
      toast({ title: 'Update Failed', description: e.message || 'Could not update the order.', variant: 'destructive' });
    }
  };

  const addRoundToOrder: OrderContextType['addRoundToOrder'] = async (orderId, newItems, customNotes) => {
    try {
      await ensureAuthUser();

      if (!newItems || newItems.length === 0) {
        throw new Error("No items selected for this round.");
      }

      const addOrderRoundFn = httpsCallable<any, { success: boolean; orderId: string; orderRound: number }>(
        functionsAsiaSouth1,
        'addOrderRound'
      );

      await addOrderRoundFn({
        orderId,
        items: newItems.map((item) => ({
          menuItemId: item.id,
          id: item.id,
          quantity: item.quantity,
          customizationDetails: item.customizationDetails || {},
          cartItemId: item.cartItemId,
        })),
        customNotes: typeof customNotes === 'string' ? customNotes : '',
      });

      toast({
        title: 'Round Sent to Kitchen!',
        description: 'New items have been added to your table order.',
      });
    } catch (e: any) {
      console.error('Error adding round to order:', e);
      toast({
        title: 'Could not send items',
        description: e.message || 'Failed to add round to order.',
        variant: 'destructive',
      });
      throw e;
    }
  };

  const assignDeliveryBoyToOrder: OrderContextType['assignDeliveryBoyToOrder'] = async (orderId, deliveryBoyId, deliveryTeam) => {
    try {
      const deliveryBoyData = deliveryTeam.find(d => d.id === deliveryBoyId);
      if (!deliveryBoyData) {
        throw new Error('Delivery person not found in the provided team list.');
      }

      const orderRef = doc(db, 'orders', orderId);
      await updateDoc(orderRef, {
        assignedDeliveryBoyId: deliveryBoyId,
        assignedDeliveryBoyName: deliveryBoyData.name,
        assignedDeliveryBoyContact: deliveryBoyData.contact,
        status: 'Out for Delivery'
      });

    } catch (e: any) {
      console.error('Error assigning delivery boy:', e);
      toast({ title: 'Error', description: e.message || 'Failed to assign delivery agent.', variant: 'destructive' });
    }
  };

  const addRatingToOrderItem: OrderContextType['addRatingToOrderItem'] = async (orderId, itemIndex, rating, feedback) => {
    try {
      await runTransaction(db, async (transaction) => {
        const orderRef = doc(db, 'orders', orderId);
        const orderSnap = await transaction.get(orderRef);
        if (!orderSnap.exists()) throw new Error("Order not found!");

        const orderData = orderSnap.data() as Order;
        const itemToRate = orderData.items[itemIndex];
        if (!itemToRate) {
          throw new Error("Item not found at the specified index in the order.");
        }

        let menuItemRef: any = null;
        let menuItemSnap: any = null;
        if (itemToRate.id) {
          menuItemRef = doc(db, 'menuItems', itemToRate.id);
          menuItemSnap = await transaction.get(menuItemRef);
        } else {
          console.warn("CRITICAL: Found item in order but it's missing a MenuItem ID.", { orderId, itemToRate });
        }

        const updatedItems = [...orderData.items];
        const feedbackToSet = rating >= 3 ? '' : (feedback ?? updatedItems[itemIndex].feedback ?? '');
        const oldRating = updatedItems[itemIndex].rating;
        updatedItems[itemIndex] = { ...updatedItems[itemIndex], rating, feedback: feedbackToSet };
        transaction.update(orderRef, { items: updatedItems });

        if (menuItemSnap && menuItemSnap.exists()) {
          const menuItemData = menuItemSnap.data() as MenuItem;
          const currentSum = menuItemData.totalRatingSum || 0;
          const currentCount = menuItemData.ratingCount || 0;
          let newSum = currentSum;
          let newCount = currentCount;

          if (oldRating !== undefined && oldRating !== null) {
            newSum = currentSum - oldRating + rating;
          } else {
            newSum = currentSum + rating;
            newCount = currentCount + 1;
          }

          transaction.update(menuItemRef, {
            totalRatingSum: newSum,
            ratingCount: newCount,
          });
        } else if (itemToRate.id) {
          console.warn(`Could not find MenuItem with id ${itemToRate.id} to aggregate rating.`);
        }
      });
      toast({ title: 'Rating Submitted!', description: 'Thank you for your feedback.' });
    } catch (e: any) {
      console.error('Error adding rating:', e);
      toast({ title: 'Error', description: 'Failed to submit rating.', variant: 'destructive' });
    }
  };

  const addRatingToVendor: OrderContextType['addRatingToVendor'] = async (orderId, rating, feedback) => {
    const feedbackToSet = rating >= 3 ? '' : (feedback ?? '');
    try {
      await runTransaction(db, async (transaction) => {
        const orderRef = doc(db, 'orders', orderId);
        const orderSnap = await transaction.get(orderRef);
        if (!orderSnap.exists()) throw new Error("Order not found!");

        const orderData = orderSnap.data() as Order;
        const vendorRef = doc(db, 'vendors', orderData.vendorUsername);
        const vendorSnap = await transaction.get(vendorRef);
        if (!vendorSnap.exists()) throw new Error("Vendor not found!");

        const oldRating = orderData.vendorRating;

        transaction.update(orderRef, { vendorRating: rating, vendorFeedback: feedbackToSet });

        const vendorData = vendorSnap.data() as Vendor;
        const currentSum = vendorData.totalRatingSum || 0;
        const currentCount = vendorData.ratingCount || 0;

        let newSum = currentSum;
        let newCount = currentCount;

        if (oldRating !== undefined && oldRating !== null) {
          newSum = currentSum - oldRating + rating;
        } else {
          newSum = currentSum + rating;
          newCount = currentCount + 1;
        }

        transaction.update(vendorRef, {
          totalRatingSum: newSum,
          ratingCount: newCount,
        });
      });

      toast({ title: 'Vendor Rating Submitted!', description: 'Thank you for helping us improve.' });

    } catch (e: any) {
      console.error('Error adding vendor rating:', e);
      toast({ title: 'Error', description: e.message || 'Failed to submit vendor rating.', variant: 'destructive' });
    }
  };


  const addResponseToOrderItem: OrderContextType['addResponseToOrderItem'] = async (orderId, cartItemId, response) => {
    try {
      await runTransaction(db, async (transaction) => {
        const orderRef = doc(db, 'orders', orderId);
        const orderSnap = await transaction.get(orderRef);
        if (!orderSnap.exists()) throw new Error("Order not found!");

        const orderData = orderSnap.data() as Order;
        const updatedItems = orderData.items.map(item =>
          item.cartItemId === cartItemId ? { ...item, vendorResponse: response } : item
        );
        transaction.update(orderRef, { items: updatedItems });
      });
    } catch (e) {
      console.error('Error adding vendor response:', e);
      toast({ title: 'Error', description: 'Failed to submit response.', variant: 'destructive' });
    }
  };

  const fetchAllOrders = useCallback(async (): Promise<Order[]> => {
    try {
      const q = collection(db, 'orders');
      const snap = await getDocs(q);
      const all = snap.docs.map(d => {
        const data = d.data();
        return {
          orderId: d.id,
          ...data,
          customNotes: getOrderNotes(data.customNotes, data.vendorUsername),
        } as Order;
      });
      setOrders(all);
      return all;
    } catch (e) {
      console.error('Error fetching all orders:', e);
      setOrders([]);
      return [];
    }
  }, []);

  const removeOrder = async (orderId: string) => {
    try {
      await runTransaction(db, async (transaction) => {
        const orderRef = doc(db, 'orders', orderId);
        const orderSnap = await transaction.get(orderRef);
        if (!orderSnap.exists()) {
          throw new Error("Order not found.");
        }
        const orderData = orderSnap.data() as Order;
        const vendorUsername = orderData.vendorUsername;

        if (orderData.pointsRedeemed && orderData.pointsRedeemed > 0) {
          const customerRef = doc(db, 'customers', orderData.customerUsername);
          const customerSnap = await transaction.get(customerRef);
          if (customerSnap.exists()) {
            const isCompleted = orderData.status === 'Delivered' || orderData.status === 'Picked Up';
            if (isCompleted) {
              transaction.update(customerRef, {
                [`hyperPoints.${vendorUsername}`]: increment(orderData.pointsRedeemed),
              });
            } else {
              transaction.update(customerRef, {
                [`lockedPoints.${vendorUsername}`]: increment(-orderData.pointsRedeemed),
              });
            }
          }
        }

        if ((orderData.status === 'Delivered' || orderData.status === 'Picked Up') && orderData.pointsEarned && orderData.pointsEarned > 0) {
          const customerRef = doc(db, 'customers', orderData.customerUsername);
          const customerSnap = await transaction.get(customerRef);
          if (customerSnap.exists()) {
            transaction.update(customerRef, {
              [`hyperPoints.${vendorUsername}`]: increment(-orderData.pointsEarned),
            });
          }
        }

        transaction.delete(orderRef);
      });

      setOrders(prevOrders => prevOrders.filter(order => order.orderId !== orderId));

      toast({ title: 'Success', description: 'Order has been deleted and points adjusted.' });
    } catch (e: any) {
      console.error("Error removing order:", e);
      toast({ title: 'Error', description: e.message || 'Could not remove the order.', variant: 'destructive' });
      throw e;
    }
  };

  const bulkDeleteCancelledOrdersForVendor = async (vendorUsername: string) => {
    try {
      const q = query(
        collection(db, 'orders'),
        where('vendorUsername', '==', vendorUsername),
        where('status', '==', 'Cancelled')
      );
      const snapshot = await getDocs(q);

      if (snapshot.empty) {
        toast({ title: 'No Orders Found', description: 'There are no cancelled orders to delete for this vendor.' });
        return;
      }

      const batch = writeBatch(db);
      snapshot.docs.forEach(doc => {
        batch.delete(doc.ref);
      });

      await batch.commit();

      toast({ title: 'Success', description: `${snapshot.size} cancelled orders have been deleted.` });
    } catch (error: any) {
      console.error("Error in bulk delete:", error);
      toast({ title: 'Error', description: error.message || 'Failed to delete orders.', variant: 'destructive' });
    }
  };

  const toggleItemServed = async (orderId: string, itemCartItemId: string, served: boolean) => {
    try {
      const orderRef = doc(db, 'orders', orderId);
      const orderSnap = await getDoc(orderRef);
      if (!orderSnap.exists()) throw new Error('Order not found');

      const orderData = orderSnap.data() as Order;
      const updatedItems = (orderData.items || []).map((item) => {
        if (item.cartItemId === itemCartItemId) {
          return {
            ...item,
            served,
            servedAt: served ? new Date().toISOString() : null,
          };
        }
        return item;
      });

      await updateDoc(orderRef, { items: updatedItems });
      toast({
        title: served ? 'Item Marked Served' : 'Item Marked Pending',
        description: 'Floor status updated in real time.',
      });
    } catch (err: any) {
      console.error('Failed to update item served status:', err);
      toast({
        title: 'Update failed',
        description: err.message || 'Could not update item status',
        variant: 'destructive',
      });
    }
  };

  const markRoundServed = async (orderId: string, roundNumber: number) => {
    try {
      const orderRef = doc(db, 'orders', orderId);
      const orderSnap = await getDoc(orderRef);
      if (!orderSnap.exists()) throw new Error('Order not found');

      const orderData = orderSnap.data() as Order;
      const nowIso = new Date().toISOString();
      const updatedItems = (orderData.items || []).map((item) => {
        if ((item.round || 1) === roundNumber) {
          return { ...item, served: true, servedAt: nowIso };
        }
        return item;
      });

      await updateDoc(orderRef, { items: updatedItems });
      toast({
        title: `Round ${roundNumber} Served`,
        description: `All items in Round ${roundNumber} marked served.`,
      });
    } catch (err: any) {
      console.error('Failed to mark round served:', err);
      toast({ title: 'Update failed', description: err.message, variant: 'destructive' });
    }
  };

  const transferOrderTable: OrderContextType['transferOrderTable'] = async (orderIds, newTableId) => {
    const targetIds = Array.isArray(orderIds) ? orderIds.filter(Boolean) : [orderIds].filter(Boolean);
    const cleanNewTable = String(newTableId).trim();
    if (targetIds.length === 0 || !cleanNewTable) {
      throw new Error('Valid order and target table number are required.');
    }

    try {
      await runTransaction(db, async (transaction) => {
        const snapshots = await Promise.all(
          targetIds.map((id) => transaction.get(doc(db, 'orders', id)))
        );

        const nowIso = new Date().toISOString();

        snapshots.forEach((orderSnap, idx) => {
          if (!orderSnap.exists()) {
            throw new Error(`Order ${targetIds[idx]} not found.`);
          }
          const orderData = orderSnap.data() as Order;
          const prevCustomer = orderData.customer || ({} as Customer);
          const prevName = prevCustomer.name || '';
          const shouldReplaceName = !prevName || prevName === 'Unknown' || /^Table\s+\d+$/i.test(prevName.trim());

          const updatedCustomer = {
            ...prevCustomer,
            name: shouldReplaceName ? `Table ${cleanNewTable}` : prevName,
            address: `Table ${cleanNewTable} (Dine-In)`,
          };

          transaction.update(doc(db, 'orders', targetIds[idx]), {
            tableId: cleanNewTable,
            customer: updatedCustomer,
            updatedAt: nowIso,
          });
        });
      });

      toast({
        title: `Moved to Table ${cleanNewTable}`,
        description: `Active order has been transferred to Table ${cleanNewTable}.`,
      });
    } catch (err: any) {
      console.error('Failed to transfer table:', err);
      toast({
        title: 'Table Transfer Failed',
        description: err.message || 'Could not move order to the selected table.',
        variant: 'destructive',
      });
      throw err;
    }
  };

  const value = useMemo(() => ({
    orders,
    setOrders,
    loadUserOrders,
    addOrder,
    toggleItemServed,
    markRoundServed,
    transferOrderTable,
    updateOrderStatus,
    updateOrderItems,
    addRoundToOrder,
    assignDeliveryBoyToOrder,
    addRatingToOrderItem,
    addRatingToVendor,
    addResponseToOrderItem,
    fetchAllOrders,
    removeOrder,
    bulkDeleteCancelledOrdersForVendor,
  }), [orders, fetchAllOrders, loadUserOrders]);

  return <OrderContext.Provider value={value}>{children}</OrderContext.Provider>;
};

export const useOrder = () => {
  const ctx = useContext(OrderContext);
  if (!ctx) throw new Error('useOrder must be used within an OrderProvider');
  return ctx;
};
