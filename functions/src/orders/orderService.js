'use strict';

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
const crypto = require('crypto');

if (admin.apps.length === 0) {
  admin.initializeApp();
}

const db = admin.firestore();
const { FieldValue } = admin.firestore;

const VALID_CHANNELS = new Set([
  'ONLINE_DELIVERY',
  'ONLINE_PICKUP',
  'QR_DINE_IN',
  'POS_DINE_IN',
  'POS_TAKE_AWAY',
]);

/**
 * Haversine distance in kilometers between two lat/lng coordinates.
 */
function calculateDistanceInKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Safely extracts customNotes whether stored as a string or legacy vendor-keyed object.
 */
function getOrderNotesText(notes, vendorUsername) {
  if (!notes) return '';
  if (typeof notes === 'string') return notes.trim();
  if (typeof notes === 'object') {
    if (vendorUsername && typeof notes[vendorUsername] === 'string') {
      return notes[vendorUsername].trim();
    }
    return Object.values(notes)
      .filter((v) => typeof v === 'string' && v.trim())
      .join(' | ')
      .trim();
  }
  return String(notes).trim();
}

/**
 * Computes authoritative server-side item unit price, validates mandatory
 * customization groups and option availability, and builds the exact item shape
 * expected by onOrderCancelled and sendOrderNotification.
 */
function buildVerifiedOrderItem(itemData, reqItem, vendorData, roundNumber, isDineInOrPos) {
  const quantity = Number(reqItem.quantity);
  if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 100) {
    throw new HttpsError('invalid-argument', `Invalid quantity for item ${itemData.name || reqItem.menuItemId}.`);
  }

  if (itemData.isAvailable === false) {
    throw new HttpsError('failed-precondition', `${itemData.name} is no longer available.`);
  }

  if (itemData.vendorUsername && itemData.vendorUsername !== vendorData.username) {
    throw new HttpsError('invalid-argument', `Item ${itemData.name} does not belong to vendor ${vendorData.username}.`);
  }

  const customizationDetails =
    reqItem.customizationDetails && typeof reqItem.customizationDetails === 'object'
      ? reqItem.customizationDetails
      : {};

  const dbGroups = Array.isArray(itemData.customizations) ? itemData.customizations : [];
  const hasMandatoryCustomization = dbGroups.some((g) => Number(g.minSelect || 0) > 0);

  let optionsTotal = 0;
  const filteredCustomizations = [];
  const selectedOptionLabels = [];

  for (const group of dbGroups) {
    const rawSelection = customizationDetails[group.id];
    const selectedIds = Array.isArray(rawSelection)
      ? rawSelection.filter(Boolean)
      : rawSelection
      ? [rawSelection]
      : [];

    const minSelect = Number(group.minSelect || 0);
    const maxSelect = group.maxSelect !== undefined && group.maxSelect !== null ? Number(group.maxSelect) : null;

    if (minSelect > 0 && selectedIds.length < minSelect) {
      throw new HttpsError(
        'invalid-argument',
        `Please select at least ${minSelect} option(s) for ${group.name} on ${itemData.name}.`
      );
    }

    if (maxSelect !== null && maxSelect > 0 && selectedIds.length > maxSelect) {
      throw new HttpsError(
        'invalid-argument',
        `Too many options selected for ${group.name} on ${itemData.name}.`
      );
    }

    if (selectedIds.length > 0) {
      const groupOptions = Array.isArray(group.options) ? group.options : [];
      const matchedOptions = [];

      for (const optId of selectedIds) {
        const opt = groupOptions.find((o) => o.id === optId);
        if (!opt) {
          throw new HttpsError(
            'invalid-argument',
            `Invalid option "${optId}" for ${group.name} on ${itemData.name}.`
          );
        }
        if (opt.isAvailable === false) {
          throw new HttpsError(
            'failed-precondition',
            `Option "${opt.name}" for ${itemData.name} is currently unavailable.`
          );
        }

        const optPrice =
          isDineInOrPos && opt.dineInPrice !== undefined && opt.dineInPrice !== null && Number(opt.dineInPrice) > 0
            ? Number(opt.dineInPrice)
            : Number(opt.price || 0);

        optionsTotal += optPrice;
        selectedOptionLabels.push(opt.name);
        matchedOptions.push({
          id: opt.id,
          name: opt.name,
          price: optPrice,
        });
      }

      if (matchedOptions.length > 0) {
        filteredCustomizations.push({
          id: group.id,
          name: group.name,
          options: matchedOptions,
        });
      }
    }
  }

  let basePrice = 0;
  if (Number(itemData.price || 0) === 0 || hasMandatoryCustomization) {
    basePrice = 0;
  } else if (
    isDineInOrPos &&
    itemData.dineInPrice !== undefined &&
    itemData.dineInPrice !== null &&
    Number(itemData.dineInPrice) > 0
  ) {
    basePrice = Number(itemData.dineInPrice);
  } else if (
    itemData.isDiscountActive &&
    itemData.discountPrice !== undefined &&
    itemData.discountPrice !== null &&
    Number(itemData.discountPrice) > 0
  ) {
    basePrice = Number(itemData.discountPrice);
  } else {
    basePrice = Number(itemData.price || 0);
  }

  const unitPrice = Number((basePrice + optionsTotal).toFixed(2));
  const menuItemId = reqItem.menuItemId || reqItem.id;
  const cartItemId =
    reqItem.cartItemId ||
    `${menuItemId}_r${roundNumber}_${Math.random().toString(36).substring(2, 7)}`;

  return {
    id: menuItemId,
    menuItemId,
    name: itemData.name,
    price: unitPrice,
    quantity,
    vendorUsername: vendorData.username,
    shopName: vendorData.shopName || vendorData.name || itemData.shopName || '',
    isVeg: itemData.isVeg !== undefined ? Boolean(itemData.isVeg) : true,
    customizationDetails,
    customizations: filteredCustomizations,
    selectedOptionsText: selectedOptionLabels.join(', '),
    cartItemId,
    round: roundNumber,
    served: false,
    servedAt: null,
  };
}

/**
 * Validates and deducts base or variant stock inside a Firestore transaction
 * when vendorData.isInventory === true (symmetrical with onOrderCancelled).
 */
function validateAndPrepareStockUpdates(itemSnapshots, verifiedItems, vendorData) {
  if (vendorData.isInventory !== true) {
    return [];
  }

  const itemsByMenuId = {};
  for (const item of verifiedItems) {
    if (!itemsByMenuId[item.menuItemId]) itemsByMenuId[item.menuItemId] = [];
    itemsByMenuId[item.menuItemId].push(item);
  }

  const stockUpdates = [];

  for (const [menuItemId, items] of Object.entries(itemsByMenuId)) {
    const itemData = itemSnapshots[menuItemId];
    if (!itemData) continue;

    const dbGroups = Array.isArray(itemData.customizations) ? itemData.customizations : [];
    const isVariantBased =
      Number(itemData.price || 0) === 0 ||
      dbGroups.some((g) => (g.options || []).some((opt) => opt.stock !== undefined && opt.stock !== null));

    const updatePayload = {};

    if (dbGroups.length > 0) {
      let modified = false;
      const clonedCustomizations = JSON.parse(JSON.stringify(dbGroups));

      for (const cartItem of items) {
        for (const group of clonedCustomizations) {
          const selected = cartItem.customizationDetails?.[group.id];
          if (!selected) continue;
          const ids = Array.isArray(selected) ? selected : [selected];
          for (const opt of group.options || []) {
            if (ids.includes(opt.id) && opt.stock !== undefined && opt.stock !== null) {
              if (Number(opt.stock) < cartItem.quantity) {
                throw new HttpsError(
                  'failed-precondition',
                  `Not enough stock for ${itemData.name} (${opt.name}). Only ${opt.stock} left.`
                );
              }
              opt.stock = Number(opt.stock) - cartItem.quantity;
              modified = true;
            }
          }
        }
      }

      if (modified) {
        updatePayload.customizations = clonedCustomizations;
      }
    }

    if (!isVariantBased && itemData.stock !== undefined && itemData.stock !== null) {
      const totalQty = items.reduce((sum, i) => sum + i.quantity, 0);
      if (Number(itemData.stock) < totalQty) {
        throw new HttpsError(
          'failed-precondition',
          `Not enough stock for ${itemData.name}. Only ${itemData.stock} left.`
        );
      }
      updatePayload.stock = FieldValue.increment(-totalQty);
    }

    if (Object.keys(updatePayload).length > 0) {
      stockUpdates.push({
        ref: db.collection('menuItems').doc(menuItemId),
        payload: updatePayload,
      });
    }
  }

  return stockUpdates;
}

/**
 * Computes delivery distance & slab charge from settings/delivery_settings.
 */
function computeDeliveryCharge(deliveryConfig, vendorData, customerSnapshot) {
  if (!deliveryConfig) {
    return { deliveryDistanceKm: 0, deliveryCharge: 0, distanceCalculationType: '' };
  }

  const custLat = Number(customerSnapshot?.latitude);
  const custLng = Number(customerSnapshot?.longitude);
  const vendLat = Number(vendorData?.latitude);
  const vendLng = Number(vendorData?.longitude);

  if (!custLat || !custLng || !vendLat || !vendLng) {
    return { deliveryDistanceKm: 0, deliveryCharge: 0, distanceCalculationType: '' };
  }

  const rawDist = calculateDistanceInKm(custLat, custLng, vendLat, vendLng);
  const multiplier = Number(deliveryConfig.distanceMultiplier ?? 1.0);
  const adjustedDist = rawDist * multiplier;
  const deliveryDistanceKm = parseFloat(adjustedDist.toFixed(2));

  if (deliveryConfig.isEnabled !== true) {
    return { deliveryDistanceKm, deliveryCharge: 0, distanceCalculationType: '' };
  }

  const vendorFreeKm = Number(vendorData.freeDeliveryDistanceKm || 0);
  if (vendorFreeKm > 0 && adjustedDist <= vendorFreeKm) {
    return { deliveryDistanceKm, deliveryCharge: 0, distanceCalculationType: 'FREE-VENDOR-RADIUS' };
  }

  const slabs = Array.isArray(deliveryConfig.slabs) ? deliveryConfig.slabs : [];
  const slab = slabs.find((s) => adjustedDist >= s.minKm && adjustedDist <= s.maxKm);
  return {
    deliveryDistanceKm,
    deliveryCharge: slab ? Number(slab.charge || 0) : 0,
    distanceCalculationType: 'SL-1.3',
  };
}

/**
 * Callable Cloud Function: createOrder
 * Authoritative server-side order creation for Web & Android across all 5 channels.
 */
exports.createOrder = onCall(
  {
    region: 'asia-south1',
    secrets: ['RAZORPAY_KEY_SECRET'],
  },
  async (request) => {
    if (!request.auth || !request.auth.uid) {
      throw new HttpsError('unauthenticated', 'Authentication is required to place an order.');
    }

    const uid = request.auth.uid;
    const data = request.data || {};
    const {
      orderChannel,
      items,
      paymentMethod,
      deliveryOptions = {},
      customerSnapshot = {},
      tableId,
      tableSessionId,
      locationVerified,
      locationReason,
      locationDistanceMeters,
      orderRound,
      customNotes = {},
      redeemPoints = false,
      paymentDetails,
      idempotencyKey,
    } = data;

    if (!VALID_CHANNELS.has(orderChannel)) {
      throw new HttpsError('invalid-argument', `Invalid orderChannel: ${orderChannel}`);
    }

    if (!Array.isArray(items) || items.length === 0) {
      throw new HttpsError('invalid-argument', 'Order must contain at least one item.');
    }

    const isDineInChannel = orderChannel === 'QR_DINE_IN' || orderChannel === 'POS_DINE_IN';
    const isPosChannel = orderChannel === 'POS_DINE_IN' || orderChannel === 'POS_TAKE_AWAY';
    const isDineInOrPos = isDineInChannel || isPosChannel;
    const isOnlineAppOrder = orderChannel === 'ONLINE_DELIVERY' || orderChannel === 'ONLINE_PICKUP';

    if (isDineInChannel && !tableId) {
      throw new HttpsError('invalid-argument', 'tableId is required for Dine-In orders.');
    }

    if (paymentMethod === 'COD' && orderChannel !== 'ONLINE_DELIVERY') {
      throw new HttpsError(
        'invalid-argument',
        'Cash on Delivery (COD) is only available for Home Delivery orders.'
      );
    }

    // Group requested items by vendorUsername
    const itemsByVendor = {};
    for (const reqItem of items) {
      const vUser = reqItem.vendorUsername;
      const mId = reqItem.menuItemId || reqItem.id;
      if (!vUser || !mId) {
        throw new HttpsError('invalid-argument', 'Each item must include vendorUsername and menuItemId.');
      }
      if (!itemsByVendor[vUser]) itemsByVendor[vUser] = [];
      itemsByVendor[vUser].push({ ...reqItem, menuItemId: mId });
    }

    const vendorUsernames = Object.keys(itemsByVendor);
    if (isDineInOrPos && vendorUsernames.length > 1) {
      throw new HttpsError('invalid-argument', 'Dine-In and POS orders support one vendor per order.');
    }

    // POS role check
    if (isPosChannel) {
      const targetVendor = vendorUsernames[0];
      if (uid !== targetVendor && uid.toLowerCase() !== targetVendor.toLowerCase()) {
        throw new HttpsError('permission-denied', 'Only the owning vendor can place POS orders.');
      }
    }

    // Validate Razorpay signature before starting transaction for Pay Now / ONLINE
    const isRazorpayPayment = paymentMethod === 'Pay Now' || paymentMethod === 'ONLINE';
    const isOnlinePayment =
      isRazorpayPayment || paymentMethod === 'UPI' || paymentMethod === 'PAY_NOW';
    if (isRazorpayPayment) {
      if (
        !paymentDetails?.razorpay_order_id ||
        !paymentDetails?.razorpay_payment_id ||
        !paymentDetails?.razorpay_signature
      ) {
        throw new HttpsError('invalid-argument', 'Missing Razorpay payment verification details.');
      }
      const keySecret = process.env.RAZORPAY_KEY_SECRET;
      if (!keySecret) {
        throw new HttpsError('internal', 'Payment gateway secret is not configured on the server.');
      }
      const expectedSig = crypto
        .createHmac('sha256', keySecret)
        .update(`${paymentDetails.razorpay_order_id}|${paymentDetails.razorpay_payment_id}`)
        .digest('hex');
      if (expectedSig !== paymentDetails.razorpay_signature) {
        throw new HttpsError('permission-denied', 'Invalid Razorpay payment signature.');
      }
    }

    const rawIdempKey = idempotencyKey || paymentDetails?.razorpay_order_id || null;
    const idempDocId = rawIdempKey
      ? `${uid}_${String(rawIdempKey).replace(/[^a-zA-Z0-9_-]/g, '_')}`
      : null;

    const result = await db.runTransaction(async (transaction) => {
      // --- 1. READ PHASE (all reads must precede writes) ---
      let idempRef = null;
      if (idempDocId) {
        idempRef = db.collection('order_idempotency').doc(idempDocId);
        const idempSnap = await transaction.get(idempRef);
        if (idempSnap.exists) {
          return { ...idempSnap.data().result, duplicate: true };
        }
      }

      const counterRef = db.collection('counters').doc('orderCounter');
      const counterSnap = await transaction.get(counterRef);
      let currentNumber =
        counterSnap.exists && typeof counterSnap.data().currentID === 'number'
          ? counterSnap.data().currentID
          : 0;

      // Read delivery settings if needed
      let deliveryConfig = null;
      if (isOnlineAppOrder) {
        const settingsSnap = await transaction.get(db.collection('settings').doc('delivery_settings'));
        if (settingsSnap.exists) {
          deliveryConfig = settingsSnap.data();
        } else {
          const fallbackSnap = await transaction.get(db.collection('site-settings').doc('delivery'));
          if (fallbackSnap.exists) deliveryConfig = fallbackSnap.data();
        }
      }

      // Read all vendor docs
      const vendorMap = {};
      for (const vUser of vendorUsernames) {
        const vSnap = await transaction.get(db.collection('vendors').doc(vUser));
        if (!vSnap.exists) {
          throw new HttpsError('not-found', `Vendor ${vUser} not found.`);
        }
        vendorMap[vUser] = { username: vUser, ...vSnap.data() };
      }

      // Read all unique menuItem docs
      const uniqueMenuIds = Array.from(new Set(items.map((i) => i.menuItemId || i.id)));
      const itemSnapshots = {};
      for (const mId of uniqueMenuIds) {
        const mSnap = await transaction.get(db.collection('menuItems').doc(mId));
        if (!mSnap.exists) {
          throw new HttpsError('not-found', `Menu item ${mId} no longer exists.`);
        }
        itemSnapshots[mId] = mSnap.data();
      }

      // Read customer doc if online order and redeeming points
      let customerDocData = null;
      const shouldAttemptRedeem = Boolean(redeemPoints) && isOnlineAppOrder && vendorUsernames.length === 1;
      if (shouldAttemptRedeem) {
        const custSnap = await transaction.get(db.collection('customers').doc(uid));
        if (custSnap.exists) {
          customerDocData = custSnap.data();
        }
      }

      // --- 2. COMPUTE & VALIDATE PHASE ---
      const nowIso = new Date().toISOString();
      const totalVendorCount = vendorUsernames.length;
      const preparedOrders = [];
      const allStockUpdates = [];
      const newOrderIds = [];
      let grandTotalAcrossVendors = 0;

      const customerUsername = isPosChannel ? vendorUsernames[0] : uid;
      const baseCustomer = isDineInChannel
        ? {
            name: customerSnapshot?.name || `Table ${tableId}`,
            contact: customerSnapshot?.contact || '',
            address: `Table ${tableId} (Dine-In)`,
            email: customerSnapshot?.email || '',
          }
        : {
            name: customerSnapshot?.name || 'Customer',
            contact: customerSnapshot?.contact || '',
            address: customerSnapshot?.address || '',
            email: customerSnapshot?.email || '',
          };

      for (let idx = 0; idx < totalVendorCount; idx++) {
        const vUser = vendorUsernames[idx];
        const v = vendorMap[vUser];
        const reqVendorItems = itemsByVendor[vUser];

        const perVendorOpt =
          deliveryOptions && typeof deliveryOptions === 'object' ? deliveryOptions[vUser] : null;
        const isVendorHomeDelivery =
          isOnlineAppOrder &&
          (perVendorOpt === 'Home Delivery' || (!perVendorOpt && orderChannel === 'ONLINE_DELIVERY'));

        if (paymentMethod === 'COD' && !isVendorHomeDelivery) {
          throw new HttpsError(
            'invalid-argument',
            'Cash on Delivery (COD) is only available for Home Delivery orders.'
          );
        }

        const resolvedCustomer = isVendorHomeDelivery
          ? {
              ...baseCustomer,
              latitude: Number(customerSnapshot?.latitude || 0),
              longitude: Number(customerSnapshot?.longitude || 0),
            }
          : baseCustomer;

        if (isDineInChannel && !v.canAcceptDineIn) {
          throw new HttpsError(
            'failed-precondition',
            `${v.shopName || v.name || vUser} has not activated Dine-In self-ordering.`
          );
        }

        const roundNum = Number(orderRound || 1);
        const verifiedItems = reqVendorItems.map((reqItem) =>
          buildVerifiedOrderItem(itemSnapshots[reqItem.menuItemId], reqItem, v, roundNum, isDineInOrPos)
        );

        const stockUpdates = validateAndPrepareStockUpdates(itemSnapshots, verifiedItems, v);
        allStockUpdates.push(...stockUpdates);

        const originalSubtotal = Number(
          verifiedItems.reduce((sum, i) => sum + i.price * i.quantity, 0).toFixed(2)
        );

        const vendorDeliveryOption = isOnlineAppOrder
          ? isVendorHomeDelivery
            ? 'Home Delivery'
            : 'Self Pickup'
          : orderChannel === 'POS_TAKE_AWAY'
          ? 'Self Pickup'
          : 'Dine-In';

        const { deliveryDistanceKm, deliveryCharge, distanceCalculationType } = isVendorHomeDelivery
          ? computeDeliveryCharge(deliveryConfig, v, customerSnapshot)
          : { deliveryDistanceKm: 0, deliveryCharge: 0, distanceCalculationType: '' };

        // HyperPoints validation (locking is handled by manageHyperPoints Cloud Run trigger)
        let pointsEarned = 0;
        let pointsRedeemed = 0;
        let discountAmount = 0;

        if (shouldAttemptRedeem && v.isRewardsEnabled && v.rewardsConfig) {
          const totalHp = Number(customerDocData?.hyperPoints?.[vUser] || 0);
          const lockedHp =
            typeof customerDocData?.lockedPoints === 'object'
              ? Number(customerDocData.lockedPoints?.[vUser] || 0)
              : Number(customerDocData?.lockedPoints || 0);
          const availableHp = Math.max(0, totalHp - lockedHp);

          const minRedeemPoints = Number(
            v.rewardsConfig.minRedemptionPoints ?? v.rewardsConfig.minRedeemPoints ?? 100
          );
          const pointValue = Number(v.rewardsConfig.pointValue || 0.25);

          if (availableHp < minRedeemPoints || availableHp <= 0) {
            throw new HttpsError(
              'failed-precondition',
              'Insufficient available HyperPoints to redeem for this vendor.'
            );
          }

          const maxRedeemablePoints = Math.min(Math.floor(availableHp / 100) * 100, 200);
          if (maxRedeemablePoints <= 0) {
            throw new HttpsError(
              'failed-precondition',
              'Insufficient available HyperPoints to redeem for this vendor.'
            );
          }

          const maxDiscount = originalSubtotal;
          const potentialDiscount = maxRedeemablePoints * pointValue;
          discountAmount = Number(Math.min(potentialDiscount, maxDiscount).toFixed(2));
          pointsRedeemed = Math.ceil(discountAmount / pointValue);
        } else if (isOnlineAppOrder && v.isRewardsEnabled && v.rewardsConfig && uid !== vUser) {
          const spendUnit = Number(v.rewardsConfig.spend || 0);
          const earnPts = Number(v.rewardsConfig.points || 0);
          if (spendUnit > 0 && earnPts > 0) {
            pointsEarned = Math.floor(originalSubtotal / spendUnit) * earnPts;
          }
        }

        // ₹5 Platform Fee strictly for ONLINE_DELIVERY & ONLINE_PICKUP (₹0 for POS & Dine-In)
        let orderPlatformFee = 0;
        if (isOnlineAppOrder) {
          const baseSplit = Number((5.0 / totalVendorCount).toFixed(2));
          if (idx === totalVendorCount - 1) {
            const priorTotal = Number((baseSplit * (totalVendorCount - 1)).toFixed(2));
            orderPlatformFee = Number((5.0 - priorTotal).toFixed(2));
          } else {
            orderPlatformFee = baseSplit;
          }
        }

        const finalPrice = originalSubtotal + deliveryCharge - discountAmount;
        const orderTotalPrice = Number(Math.max(0, finalPrice + orderPlatformFee).toFixed(2));
        grandTotalAcrossVendors += orderTotalPrice;

        const orderGatewayFee =
          isOnlinePayment && orderTotalPrice > 0 ? Number((orderTotalPrice * 0.0236).toFixed(2)) : 0;

        let commissionPercentage = 0;
        let commissionAmount = 0;
        const commissionBase = Math.max(0, originalSubtotal - discountAmount);
        if (isOnlineAppOrder && v.isCommissionOn && Number(v.commissionPercentage || 0) > 0) {
          commissionPercentage = Number(v.commissionPercentage);
          commissionAmount = Number(((commissionBase * commissionPercentage) / 100).toFixed(2));
        }

        let initialStatus = 'Order Placed';
        if (isDineInChannel) {
          const isPaidUpfront = paymentDetails?.status === 'Success';
          const isAddonRound = roundNum > 1;
          if (isPaidUpfront || isAddonRound || isPosChannel) {
            initialStatus = 'Processing';
          }
        }

        currentNumber += 1;
        const displayId = `HYPER-${currentNumber}`;
        const orderId = displayId;
        newOrderIds.push(orderId);

        const vendorNote = getOrderNotesText(customNotes, vUser);

        const orderData = {
          displayId,
          customer: resolvedCustomer,
          customerUsername,
          items: verifiedItems,
          subtotal: originalSubtotal,
          discountAmount,
          totalPrice: orderTotalPrice,
          platformFee: orderPlatformFee,
          amountPaid: orderTotalPrice,
          status: initialStatus,
          vendorUsername: vUser,
          createdAt: nowIso,
          paymentMethod: paymentMethod || (isPosChannel ? 'Pay at Counter' : 'COD'),
          deliveryOption: vendorDeliveryOption,
          vendorContact: v.contact || '',
          ...(vendorNote ? { customNotes: vendorNote } : {}),
          ...(pointsEarned > 0 ? { pointsEarned } : {}),
          ...(pointsRedeemed > 0 ? { pointsRedeemed } : {}),
          ...(isDineInChannel
            ? {
                tableId: String(tableId),
                locationVerified: Boolean(locationVerified),
                locationReason: locationReason || (locationVerified ? 'within_range' : 'unverified'),
                ...(locationDistanceMeters !== undefined && locationDistanceMeters !== null
                  ? { locationDistanceMeters: Number(locationDistanceMeters) }
                  : {}),
                orderRound: roundNum,
                tableSessionId: tableSessionId || `${vUser}-table-${tableId}-${Date.now()}`,
              }
            : {}),
          ...(isVendorHomeDelivery
            ? {
                deliveryDistanceKm,
                deliveryCharge,
                distanceCalculationType,
                riderPayout: deliveryCharge,
                paymentConfirmedAt: '',
                paymentRequestedAt: '',
                riderSettlementConfirmedAt: '',
                riderSettlementMarkedAt: '',
                riderSettlementMarkedBy: '',
                riderSettlementPaymentMode: '',
                riderSettlementRejectedReason: '',
                riderSettlementStatus: 'pending',
                vendorAddress: v.address || '',
                vendorLatitude: Number(v.latitude || 0),
                vendorLongitude: Number(v.longitude || 0),
                vendorShopName: v.shopName || v.name || '',
              }
            : {}),
          ...(commissionAmount > 0
            ? {
                commissionPercentage,
                commissionAmount,
                adminSettlementStatus: 'pending',
              }
            : {}),
          ...(isOnlinePayment
            ? {
                paymentGateway: 'Razorpay',
                ...(orderGatewayFee > 0 ? { paymentGatewayFee: orderGatewayFee } : {}),
              }
            : {}),
          paymentStatus: paymentDetails?.status === 'Success' ? 'PAID' : 'PENDING',
          ...(paymentDetails?.razorpay_order_id
            ? {
                razorpayOrderId: paymentDetails.razorpay_order_id,
                razorpayPaymentId: paymentDetails.razorpay_payment_id,
              }
            : {}),
        };

        preparedOrders.push({
          orderId,
          ref: db.collection('orders').doc(orderId),
          data: orderData,
        });
      }

      // --- 3. WRITE PHASE ---
      transaction.set(counterRef, { currentID: currentNumber }, { merge: true });

      for (const order of preparedOrders) {
        transaction.set(order.ref, order.data);
      }

      for (const stockUpd of allStockUpdates) {
        transaction.update(stockUpd.ref, stockUpd.payload);
      }

      const responsePayload = {
        success: true,
        orderIds: newOrderIds,
        totalPrice: Number(grandTotalAcrossVendors.toFixed(2)),
      };

      if (idempRef) {
        transaction.set(idempRef, {
          uid,
          createdAt: nowIso,
          result: responsePayload,
        });
      }

      return responsePayload;
    });

    return result;
  }
);

/**
 * Callable Cloud Function: addOrderRound
 * Authoritative server-side round addition for active Dine-In orders (Web & Android).
 */
exports.addOrderRound = onCall(
  {
    region: 'asia-south1',
  },
  async (request) => {
    if (!request.auth || !request.auth.uid) {
      throw new HttpsError('unauthenticated', 'Authentication is required.');
    }

    const uid = request.auth.uid;
    const { orderId, items, customNotes } = request.data || {};

    if (!orderId || !Array.isArray(items) || items.length === 0) {
      throw new HttpsError('invalid-argument', 'orderId and at least one item are required.');
    }

    const result = await db.runTransaction(async (transaction) => {
      // --- 1. READ PHASE ---
      const orderRef = db.collection('orders').doc(orderId);
      const orderSnap = await transaction.get(orderRef);

      if (!orderSnap.exists) {
        throw new HttpsError('not-found', 'Order does not exist.');
      }

      const orderData = orderSnap.data();
      const isOwnerVendor =
        orderData.vendorUsername === uid ||
        (orderData.vendorUsername && orderData.vendorUsername.toLowerCase() === uid.toLowerCase());
      const isCustomer = orderData.customerUsername === uid;

      if (!isOwnerVendor && !isCustomer) {
        throw new HttpsError('permission-denied', 'You do not have permission to add items to this order.');
      }

      if (orderData.status === 'Delivered' || orderData.status === 'Cancelled') {
        throw new HttpsError('failed-precondition', 'This table order is already completed or closed.');
      }

      const vendorSnap = await transaction.get(db.collection('vendors').doc(orderData.vendorUsername));
      if (!vendorSnap.exists) {
        throw new HttpsError('not-found', 'Vendor not found.');
      }
      const vendorData = { username: orderData.vendorUsername, ...vendorSnap.data() };

      const uniqueMenuIds = Array.from(new Set(items.map((i) => i.menuItemId || i.id).filter(Boolean)));
      if (uniqueMenuIds.length === 0) {
        throw new HttpsError('invalid-argument', 'Each item must include menuItemId.');
      }

      const itemSnapshots = {};
      for (const mId of uniqueMenuIds) {
        const mSnap = await transaction.get(db.collection('menuItems').doc(mId));
        if (!mSnap.exists) {
          throw new HttpsError('not-found', `Menu item ${mId} no longer exists.`);
        }
        itemSnapshots[mId] = mSnap.data();
      }

      // --- 2. COMPUTE & VALIDATE PHASE ---
      const nextRound = Number(orderData.orderRound || 1) + 1;
      const verifiedNewItems = items.map((reqItem) => {
        const mId = reqItem.menuItemId || reqItem.id;
        return buildVerifiedOrderItem(
          itemSnapshots[mId],
          { ...reqItem, menuItemId: mId },
          vendorData,
          nextRound,
          true
        );
      });

      const stockUpdates = validateAndPrepareStockUpdates(itemSnapshots, verifiedNewItems, vendorData);

      const addedAmount = verifiedNewItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
      const newSubtotal = Number(((orderData.subtotal || 0) + addedAmount).toFixed(2));
      const newTotalPrice = Number(((orderData.totalPrice || 0) + addedAmount).toFixed(2));

      const updatePayload = {
        items: [...(orderData.items || []), ...verifiedNewItems],
        subtotal: newSubtotal,
        totalPrice: newTotalPrice,
        amountPaid: newTotalPrice,
        orderRound: nextRound,
        updatedAt: new Date().toISOString(),
      };

      if (typeof customNotes === 'string' && customNotes.trim()) {
        const prevNote = getOrderNotesText(orderData.customNotes, orderData.vendorUsername);
        updatePayload.customNotes = prevNote
          ? `${prevNote} | [R${nextRound}]: ${customNotes.trim()}`
          : `[R${nextRound}]: ${customNotes.trim()}`;
      }

      if (orderData.status === 'Order Ready' || orderData.status === 'Order Placed') {
        updatePayload.status = 'Processing';
      }

      // --- 3. WRITE PHASE ---
      transaction.update(orderRef, updatePayload);
      for (const stockUpd of stockUpdates) {
        transaction.update(stockUpd.ref, stockUpd.payload);
      }

      return {
        success: true,
        orderId,
        orderRound: nextRound,
        subtotal: newSubtotal,
        totalPrice: newTotalPrice,
      };
    });

    return result;
  }
);

/**
 * Callable Cloud Function: updateOrderItems
 * Handles partial item edits (+ / - / remove / mark served) with exact stock-delta
 * adjustments when vendorData.isInventory === true, and safe cancellation when empty.
 */
exports.updateOrderItems = onCall(
  {
    region: 'asia-south1',
  },
  async (request) => {
    if (!request.auth || !request.auth.uid) {
      throw new HttpsError('unauthenticated', 'Authentication is required.');
    }

    const uid = request.auth.uid;
    const { orderId, items, customNotes } = request.data || {};

    if (!orderId || !Array.isArray(items)) {
      throw new HttpsError('invalid-argument', 'orderId and items array are required.');
    }

    const result = await db.runTransaction(async (transaction) => {
      // --- 1. READ PHASE ---
      const orderRef = db.collection('orders').doc(orderId);
      const orderSnap = await transaction.get(orderRef);

      if (!orderSnap.exists) {
        throw new HttpsError('not-found', 'Order does not exist.');
      }

      const orderData = orderSnap.data();
      const isOwnerVendor =
        orderData.vendorUsername === uid ||
        (orderData.vendorUsername && orderData.vendorUsername.toLowerCase() === uid.toLowerCase());
      const isCustomer = orderData.customerUsername === uid;

      if (!isOwnerVendor && !isCustomer) {
        throw new HttpsError('permission-denied', 'You do not have permission to edit this order.');
      }

      if (orderData.status === 'Delivered' || orderData.status === 'Cancelled') {
        throw new HttpsError('failed-precondition', 'This order is already completed or closed.');
      }

      if (isCustomer && !isOwnerVendor) {
        if (orderData.status !== 'Order Placed') {
          throw new HttpsError(
            'failed-precondition',
            'Order is already being prepared by the kitchen and cannot be modified directly.'
          );
        }
        const elapsedSec = (Date.now() - new Date(orderData.createdAt).getTime()) / 1000;
        if (elapsedSec > 95) {
          throw new HttpsError(
            'failed-precondition',
            'The 90-second modification grace window has expired. Please ask your server.'
          );
        }
      }

      // If all items were removed, cancel the order while keeping existing items intact
      // so onOrderCancelled restores the remaining item(s) once with zero double-restore.
      if (items.length === 0) {
        transaction.update(orderRef, {
          status: 'Cancelled',
          cancellationReason: isOwnerVendor
            ? 'Vendor cleared all items from the table.'
            : 'Customer cleared all items during grace window',
          updatedAt: new Date().toISOString(),
        });
        return { success: true, orderId, cancelled: true };
      }

      const vendorSnap = await transaction.get(db.collection('vendors').doc(orderData.vendorUsername));
      if (!vendorSnap.exists) {
        throw new HttpsError('not-found', 'Vendor not found.');
      }
      const vendorData = { username: orderData.vendorUsername, ...vendorSnap.data() };

      const oldItems = Array.isArray(orderData.items) ? orderData.items : [];
      const uniqueMenuIds = Array.from(
        new Set([
          ...oldItems.map((i) => i.menuItemId || i.id).filter(Boolean),
          ...items.map((i) => i.menuItemId || i.id).filter(Boolean),
        ])
      );

      const itemSnapshots = {};
      for (const mId of uniqueMenuIds) {
        const mSnap = await transaction.get(db.collection('menuItems').doc(mId));
        if (mSnap.exists) {
          itemSnapshots[mId] = mSnap.data();
        }
      }

      // --- 2. COMPUTE & VALIDATE PHASE ---
      const isDineInOrPos =
        orderData.deliveryOption === 'Dine-In' ||
        Boolean(orderData.tableId) ||
        orderData.customerUsername === orderData.vendorUsername;

      const verifiedNewItems = items.map((reqItem) => {
        const mId = reqItem.menuItemId || reqItem.id;
        const itemData = itemSnapshots[mId];
        if (!itemData) {
          throw new HttpsError('not-found', `Menu item ${mId} no longer exists.`);
        }
        const built = buildVerifiedOrderItem(
          itemData,
          { ...reqItem, menuItemId: mId },
          vendorData,
          Number(reqItem.round || orderData.orderRound || 1),
          isDineInOrPos
        );
        return {
          ...built,
          served: Boolean(reqItem.served),
          servedAt: reqItem.servedAt || null,
        };
      });

      const newSubtotal = Number(
        verifiedNewItems.reduce((sum, item) => sum + item.price * item.quantity, 0).toFixed(2)
      );

      if (orderData.deliveryOption !== 'Dine-In' && orderData.deliveryOption !== 'Self Pickup') {
        if (vendorData.minOrderAmount && newSubtotal < Number(vendorData.minOrderAmount)) {
          throw new HttpsError(
            'failed-precondition',
            `The new total (₹${newSubtotal.toFixed(2)}) is below the minimum order amount of ₹${Number(vendorData.minOrderAmount).toFixed(2)}.`
          );
        }
      }

      const newTotalPrice = Number(
        Math.max(
          0,
          newSubtotal +
            Number(orderData.deliveryCharge || 0) +
            Number(orderData.platformFee || 0) -
            Number(orderData.discountAmount || 0)
        ).toFixed(2)
      );

      // Compute exact stock deltas (newQty - oldQty) when vendor.isInventory === true
      const stockUpdates = [];
      if (vendorData.isInventory === true) {
        for (const mId of uniqueMenuIds) {
          const itemData = itemSnapshots[mId];
          if (!itemData) continue;

          const oldForItem = oldItems.filter((i) => (i.menuItemId || i.id) === mId);
          const newForItem = verifiedNewItems.filter((i) => i.menuItemId === mId);

          const dbGroups = Array.isArray(itemData.customizations) ? itemData.customizations : [];
          const isVariantBased =
            Number(itemData.price || 0) === 0 ||
            dbGroups.some((g) => (g.options || []).some((opt) => opt.stock !== undefined && opt.stock !== null));

          const stockPayload = {};

          if (dbGroups.length > 0) {
            const oldOptCounts = {};
            const newOptCounts = {};

            for (const oi of oldForItem) {
              for (const g of dbGroups) {
                const sel = oi.customizationDetails?.[g.id];
                const ids = Array.isArray(sel) ? sel : sel ? [sel] : [];
                for (const optId of ids) {
                  oldOptCounts[optId] = (oldOptCounts[optId] || 0) + Number(oi.quantity || 0);
                }
              }
            }
            for (const ni of newForItem) {
              for (const g of dbGroups) {
                const sel = ni.customizationDetails?.[g.id];
                const ids = Array.isArray(sel) ? sel : sel ? [sel] : [];
                for (const optId of ids) {
                  newOptCounts[optId] = (newOptCounts[optId] || 0) + Number(ni.quantity || 0);
                }
              }
            }

            let modified = false;
            const clonedCustomizations = JSON.parse(JSON.stringify(dbGroups));
            for (const group of clonedCustomizations) {
              for (const opt of group.options || []) {
                if (opt.stock === undefined || opt.stock === null) continue;
                const delta = (newOptCounts[opt.id] || 0) - (oldOptCounts[opt.id] || 0);
                if (delta !== 0) {
                  if (delta > 0 && Number(opt.stock) < delta) {
                    throw new HttpsError(
                      'failed-precondition',
                      `Not enough stock for ${itemData.name} (${opt.name}). Only ${opt.stock} left.`
                    );
                  }
                  opt.stock = Number(opt.stock) - delta;
                  modified = true;
                }
              }
            }

            if (modified) {
              stockPayload.customizations = clonedCustomizations;
            }
          }

          if (!isVariantBased && itemData.stock !== undefined && itemData.stock !== null) {
            const oldTotalQty = oldForItem.reduce((sum, i) => sum + Number(i.quantity || 0), 0);
            const newTotalQty = newForItem.reduce((sum, i) => sum + Number(i.quantity || 0), 0);
            const delta = newTotalQty - oldTotalQty;

            if (delta !== 0) {
              if (delta > 0 && Number(itemData.stock) < delta) {
                throw new HttpsError(
                  'failed-precondition',
                  `Not enough stock for ${itemData.name}. Only ${itemData.stock} left.`
                );
              }
              stockPayload.stock = FieldValue.increment(-delta);
            }
          }

          if (Object.keys(stockPayload).length > 0) {
            stockUpdates.push({
              ref: db.collection('menuItems').doc(mId),
              payload: stockPayload,
            });
          }
        }
      }

      const updatePayload = {
        items: verifiedNewItems,
        subtotal: newSubtotal,
        totalPrice: newTotalPrice,
        amountPaid: newTotalPrice,
        updatedAt: new Date().toISOString(),
      };

      if (customNotes !== undefined) {
        updatePayload.customNotes = customNotes;
      }

      // --- 3. WRITE PHASE ---
      transaction.update(orderRef, updatePayload);
      for (const stockUpd of stockUpdates) {
        transaction.update(stockUpd.ref, stockUpd.payload);
      }

      return {
        success: true,
        orderId,
        cancelled: false,
        subtotal: newSubtotal,
        totalPrice: newTotalPrice,
      };
    });

    return result;
  }
);
