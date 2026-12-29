'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Header from '@/components/header';
import { Card, CardContent, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import Image from 'next/image';
import {
  Loader2,
  PlusCircle,
  Trash2,
  Utensils,
  X,
  Check,
  Minus,
  Plus,
  IndianRupee,
  Receipt,
  Search,
  ShoppingCart,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Ban,
  Building,
  User,
  Phone,
  MapPin,
  Package,
  QrCode,
  Download,
  RefreshCw,
  Bike,
  ShoppingBag,
  MessageSquare,
  Clock,
  Share2,
  ArrowLeftRight,
  AlertTriangle,
} from 'lucide-react';
import { generateDineInBillPdf, shareDineInBillPdf } from '@/lib/generateDineInBillPdf';
import { useVendor } from '@/context/vendor-context';
import { useOrder } from '@/context/order-context';
import type { Vendor, Order, MenuItem, Category, OrderStatus } from '@/types';
import { cn } from '@/lib/utils';
import { formatLocationDistance } from '@/lib/location-utils';
import { useToast } from '@/hooks/use-toast';
import ConfirmationDialog from '@/components/confirmation-dialog';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Separator } from '@/components/ui/separator';
import { Input } from '@/components/ui/input';
import Link from 'next/link';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { format, isToday, parseISO } from 'date-fns';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useDelivery } from '@/context/delivery-context';
import CancellationReasonDialog from '@/components/cancellation-reason-dialog';
import QRCode from 'qrcode';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { createSlug } from '@/lib/utils';
import { Textarea } from '@/components/ui/textarea';
import { collection, query, where, onSnapshot, getDocs, doc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { isItemInStock } from '@/lib/vendorStatusManager';
import OrderCustomizationSheet from '@/components/order-customization-sheet';


const statusColors: Record<OrderStatus, string> = {
  'Order Placed': 'bg-blue-500',
  'Accepted': 'bg-cyan-500',
  'Processing': 'bg-yellow-500',
  'Out for Delivery': 'bg-orange-500',
  'Delivered': 'bg-green-500',
  'Cancelled': 'bg-red-500',
  'Order Ready': 'bg-teal-500',
  'Picked Up': 'bg-green-500',
};

const getOrderNotes = (notes: any, vendorUsername?: string): string => {
  if (!notes) return '';
  if (typeof notes === 'string') return notes.trim();
  if (typeof notes === 'object') {
    if (vendorUsername && notes[vendorUsername]) return String(notes[vendorUsername]).trim();
    const vals = Object.values(notes).filter(Boolean);
    return vals.join(' | ').trim();
  }
  return '';
};


const playSound = () => {
  try {
    const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
    if (!audioContext) return;

    const playTone = (frequency: number, startTime: number, duration: number) => {
      const oscillator = audioContext.createOscillator();
      const gainNode = audioContext.createGain();

      oscillator.connect(gainNode);
      gainNode.connect(audioContext.destination);

      oscillator.type = 'square';
      oscillator.frequency.setValueAtTime(frequency, startTime);
      gainNode.gain.setValueAtTime(0, startTime);
      gainNode.gain.linearRampToValueAtTime(0.3, startTime + 0.01);

      oscillator.start(startTime);
      gainNode.gain.exponentialRampToValueAtTime(0.00001, startTime + duration);
      oscillator.stop(startTime + duration);
    }

    const now = audioContext.currentTime;
    playTone(880, now, 0.15);
    playTone(880, now + 0.2, 0.15);

  } catch (e) {
    console.error("Could not play sound", e);
  }
};

const generateCartItemId = (itemId: string, options: Record<string, string | string[]>) => {
  const optionKeys = Object.keys(options || {}).sort();
  const optionString = optionKeys.map(key => {
    const value = options[key];
    return `${key}:${Array.isArray(value) ? value.sort().join(',') : value}`;
  }).join('|');
  // Only add a hyphen if there are options, preventing a trailing hyphen
  return optionString ? `${itemId}-${optionString}` : itemId;
};

const getCustomizationsText = (item: any): string | null => {
  if (Array.isArray(item.customizations) && item.customizations.length > 0) {
    const customizationDetails = item.customizationDetails;
    if (customizationDetails && Object.keys(customizationDetails).length > 0) {
      const selectedTexts: string[] = [];
      item.customizations.forEach((group: any) => {
        const selectedValue = customizationDetails[group.id];
        if (!selectedValue) return;
        const selectedIds = Array.isArray(selectedValue) ? selectedValue : [selectedValue];
        const filteredOptions = group.options.filter((opt: any) => selectedIds.includes(opt.id));
        if (filteredOptions.length > 0) {
          const optionNames = filteredOptions.map((opt: any) => opt.name).join(', ');
          selectedTexts.push(`${group.name}: ${optionNames}`);
        }
      });
      if (selectedTexts.length > 0) {
        return selectedTexts.join(', ');
      }
      return Object.entries(customizationDetails)
        .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
        .join(', ');
    } else {
      return item.customizations
        .map((group: any) => {
          const optionNames = group.options.map((opt: any) => opt.name).join(', ');
          return `${group.name}: ${optionNames}`;
        })
        .join(', ');
    }
  }

  if (item.customizationDetails && Object.keys(item.customizationDetails).length > 0) {
    return Object.entries(item.customizationDetails)
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
      .join(', ');
  }

  return null;
};

type SelectedItem = {
  cartItemId: string;
  menuItem: MenuItem;
  quantity: number;
  customizationDetails: Record<string, string | string[]>;
  price: number;
};

const POS_QUICK_NOTE_CHIPS = [
  { label: '🌶️ Less Spicy', value: 'Less Spicy', conflictsWith: 'Extra Spicy' },
  { label: '🔥 Extra Spicy', value: 'Extra Spicy', conflictsWith: 'Less Spicy' },
  { label: '🧅 No Onion/Garlic', value: 'No Onion/Garlic' },
  { label: '🍲 Starters First', value: 'Serve Starters First' },
  { label: '🥣 Soup 1-by-2', value: 'Soup 1-by-2' },
  { label: '🥡 Pack / Parcel', value: 'Pack / Parcel' },
];

const togglePosQuickNote = (currentNotes: string, targetValue: string, conflictsWith?: string): string => {
  const parts = currentNotes
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  const exists = parts.some((p) => p.toLowerCase() === targetValue.toLowerCase());
  if (exists) {
    return parts.filter((p) => p.toLowerCase() !== targetValue.toLowerCase()).join(', ');
  }

  const filtered = conflictsWith
    ? parts.filter((p) => p.toLowerCase() !== conflictsWith.toLowerCase())
    : parts;

  return [...filtered, targetValue].join(', ');
};

const AddItemDialog = ({
  open,
  onOpenChange,
  onAddItems,
  menuItems,
  categories,
  vendor,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAddItems: (
    items: { menuItem: MenuItem; quantity: number; customizationDetails?: Record<string, string | string[]>; price?: number }[],
    notes?: string
  ) => void;
  menuItems: MenuItem[];
  categories: string[];
  vendor?: Vendor | null;
}) => {
  const [selectedCategory, setSelectedCategory] = useState(categories[0] || 'All');
  const [selectedItems, setSelectedItems] = useState<SelectedItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [posNotes, setPosNotes] = useState('');
  const [customizingItem, setCustomizingItem] = useState<MenuItem | null>(null);
  const categoryScrollRef = useRef<HTMLDivElement>(null);

  const availableCategories = useMemo(() => {
    const inStockItems = menuItems.filter(item => isItemInStock(item, vendor?.isInventory));
    const activeCats = new Set<string>();
    inStockItems.forEach(item => {
      if (item.category && item.category.trim()) {
        activeCats.add(item.category.trim());
      }
    });
    // Only keep categories that actually contain at least 1 in-stock menu item
    const cats = categories.filter(cat => cat !== 'All' && activeCats.has(cat));
    activeCats.forEach(c => {
      if (!cats.includes(c)) cats.push(c);
    });
    return cats;
  }, [menuItems, categories, vendor]);

  useEffect(() => {
    if (open) {
      setSelectedItems([]);
      setSelectedCategory('All');
      setSearchQuery('');
      setPosNotes('');
      setCustomizingItem(null);
    }
  }, [open]);

  const filteredMenuItems = useMemo(() => {
    let items = menuItems.filter(
      (item) => isItemInStock(item, vendor?.isInventory)
    );

    if (searchQuery.trim()) {
      const lowercasedQuery = searchQuery.toLowerCase();
      items = items.filter(item =>
        item.name.toLowerCase().includes(lowercasedQuery)
      );
    } else if (selectedCategory !== 'All') {
      items = items.filter(item => item.category === selectedCategory);
    }

    return items;
  }, [menuItems, selectedCategory, searchQuery]);

  const handleSimpleQuantityChange = (menuItem: MenuItem, change: number | string) => {
    setSelectedItems(prev => {
      const existingIndex = prev.findIndex(i => i.menuItem.id === menuItem.id && Object.keys(i.customizationDetails).length === 0);

      let newQuantity = 0;
      if (typeof change === 'number') {
        const currentQuantity = existingIndex >= 0 ? prev[existingIndex].quantity : 0;
        newQuantity = Math.max(0, currentQuantity + change);
      } else {
        if (change === '') {
          return existingIndex >= 0 ? prev.filter((_, idx) => idx !== existingIndex) : prev;
        }
        newQuantity = parseInt(change, 10);
        if (isNaN(newQuantity) || newQuantity < 0) return prev;
      }

      if (newQuantity === 0) {
        return existingIndex >= 0 ? prev.filter((_, idx) => idx !== existingIndex) : prev;
      }

      if (existingIndex >= 0) {
        const newArr = [...prev];
        newArr[existingIndex].quantity = newQuantity;
        return newArr;
      } else {
        const price = (menuItem.dineInPrice && menuItem.dineInPrice > 0)
          ? menuItem.dineInPrice
          : (menuItem.isDiscountActive && menuItem.discountPrice ? menuItem.discountPrice : menuItem.price);
        return [...prev, {
          cartItemId: Math.random().toString(),
          menuItem,
          quantity: newQuantity,
          customizationDetails: {},
          price
        }];
      }
    });
  };

  const handleCustomizedAdd = (menuItem: MenuItem, selectedOptions: Record<string, string | string[]>, quantity: number) => {
    const hasMandatoryCustomization = menuItem.customizations?.some(c => Number(c.minSelect) === 1) ?? false;
    const basePrice = hasMandatoryCustomization ? 0 : (
      (menuItem.dineInPrice && menuItem.dineInPrice > 0)
        ? menuItem.dineInPrice
        : (menuItem.isDiscountActive && menuItem.discountPrice && menuItem.discountPrice > 0 ? menuItem.discountPrice : menuItem.price)
    );

    let totalPrice = basePrice;
    Object.entries(selectedOptions).forEach(([customizationId, selected]) => {
      const customization = menuItem.customizations?.find(c => c.id === customizationId);
      if (!customization) return;

      if (Array.isArray(selected)) {
        selected.forEach(optionId => {
          const option = customization.options.find(o => o.id === optionId);
          if (option) {
            const optPrice = (option.dineInPrice && option.dineInPrice > 0)
              ? option.dineInPrice
              : (menuItem.isDiscountActive ? option.price : (option.originalPrice || option.price));
            totalPrice += optPrice;
          }
        });
      } else {
        const option = customization.options.find(o => o.id === selected);
        if (option) {
          const optPrice = (option.dineInPrice && option.dineInPrice > 0)
            ? option.dineInPrice
            : (menuItem.isDiscountActive ? option.price : (option.originalPrice || option.price));
          totalPrice += optPrice;
        }
      }
    });

    setSelectedItems(prev => [...prev, {
      cartItemId: Math.random().toString(),
      menuItem,
      quantity,
      customizationDetails: selectedOptions,
      price: totalPrice
    }]);
  };

  const handleRemoveSelectedItem = (cartItemId: string) => {
    setSelectedItems(prev => prev.filter(item => item.cartItemId !== cartItemId));
  };

  const handleCategoryClick = (category: string) => {
    setSearchQuery('');
    setSelectedCategory(category);
  }

  const handleAddClick = () => {
    if (selectedItems.length > 0) {
      onAddItems(selectedItems, posNotes.trim() || undefined);
    }
    onOpenChange(false);
  };

  const summaryTotal = useMemo(() => {
    return selectedItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  }, [selectedItems]);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          className="max-w-3xl h-[90vh] flex flex-col p-0 rounded-3xl overflow-hidden border border-border/70 bg-card"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          {/* Dialog Header with Search */}
          <DialogHeader className="p-4 sm:p-5 pb-3 border-b border-border/50 bg-muted/20 space-y-3">
            <div className="flex items-center justify-between">
              <DialogTitle className="text-base sm:text-lg font-bold font-headline flex items-center gap-2">
                <Utensils className="h-5 w-5 text-primary" />
                <span>Add Items to Table</span>
              </DialogTitle>
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search dishes or drinks..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9 pr-9 h-9 text-xs rounded-full border-border/70 bg-background"
              />
              {searchQuery && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="absolute right-1 top-1/2 -translate-y-1/2 h-7 w-7 rounded-full"
                  onClick={() => setSearchQuery('')}
                >
                  <X className="h-3.5 w-3.5 text-muted-foreground" />
                </Button>
              )}
            </div>

            {/* Category Pills Strip with Left/Right Arrows & Wheel Scroll */}
            <div className="relative flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7 rounded-full shrink-0 text-muted-foreground hover:text-foreground hover:bg-muted"
                onClick={() => {
                  if (categoryScrollRef.current) {
                    categoryScrollRef.current.scrollBy({ left: -200, behavior: 'smooth' });
                  }
                }}
                title="Scroll categories left"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>

              <div
                ref={categoryScrollRef}
                onWheel={(e) => {
                  if (categoryScrollRef.current) {
                    e.preventDefault();
                    categoryScrollRef.current.scrollLeft += e.deltaY;
                  }
                }}
                className="flex items-center gap-1.5 overflow-x-auto py-1 scroll-smooth hide-scrollbar flex-1"
              >
                {['All', ...availableCategories].map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => handleCategoryClick(cat)}
                    className={cn(
                      "px-3 py-1 text-xs font-bold rounded-full transition-all shrink-0 cursor-pointer border whitespace-nowrap",
                      selectedCategory === cat
                        ? "bg-primary text-primary-foreground border-primary shadow-2xs"
                        : "bg-muted/80 hover:bg-muted text-muted-foreground border-border/50 hover:text-foreground"
                    )}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7 rounded-full shrink-0 text-muted-foreground hover:text-foreground hover:bg-muted"
                onClick={() => {
                  if (categoryScrollRef.current) {
                    categoryScrollRef.current.scrollBy({ left: 200, behavior: 'smooth' });
                  }
                }}
                title="Scroll categories right"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </DialogHeader>

          {/* Menu Items Grid */}
          <div className="flex-1 overflow-hidden p-3 sm:p-5 pt-3">
            <ScrollArea className="h-full pr-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {filteredMenuItems.length > 0 ? filteredMenuItems.map((item) => {
                  const isCustomizable = item.customizations && item.customizations.length > 0;
                  const simpleQuantity = isCustomizable ? 0 : (selectedItems.find(i => i.menuItem.id === item.id && Object.keys(i.customizationDetails).length === 0)?.quantity || 0);

                  const hasMandatoryOptions = item.customizations?.some(c => Number(c.minSelect) > 0) ?? false;
                  let startingPrice = 0;

                  if (!isCustomizable) {
                    startingPrice = (item.dineInPrice && item.dineInPrice > 0)
                      ? item.dineInPrice
                      : (item.isDiscountActive && item.discountPrice ? item.discountPrice : item.price);
                  } else {
                    const basePrice = hasMandatoryOptions ? 0 : (
                      (item.dineInPrice && item.dineInPrice > 0)
                        ? item.dineInPrice
                        : (item.isDiscountActive && item.discountPrice ? item.discountPrice : item.price)
                    );

                    let mandatoryCustomizationsPrice = 0;
                    item.customizations?.forEach(c => {
                      if (Number(c.minSelect) > 0) {
                        const groupMinOptionPrice = Math.min(...c.options.map(o => {
                          return (o.dineInPrice && o.dineInPrice > 0)
                            ? o.dineInPrice
                            : (item.isDiscountActive ? o.price : (o.originalPrice || o.price));
                        }));
                        if (groupMinOptionPrice !== Infinity) {
                          mandatoryCustomizationsPrice += groupMinOptionPrice;
                        }
                      }
                    });

                    const calculatedPrice = basePrice + mandatoryCustomizationsPrice;

                    if (calculatedPrice === 0) {
                      let minOptPrice = Infinity;
                      item.customizations?.forEach(group => {
                        group.options.forEach(o => {
                          const optPrice = (o.dineInPrice && o.dineInPrice > 0)
                            ? o.dineInPrice
                            : (item.isDiscountActive ? o.price : (o.originalPrice || o.price));
                          if (optPrice < minOptPrice) {
                            minOptPrice = optPrice;
                          }
                        });
                      });
                      if (minOptPrice !== Infinity) {
                        startingPrice = minOptPrice;
                      } else {
                        startingPrice = calculatedPrice;
                      }
                    } else {
                      startingPrice = calculatedPrice;
                    }
                  }

                  const isVeg = item.isVeg;

                  return (
                    <div
                      key={item.id}
                      className={cn(
                        "flex items-center justify-between p-3 rounded-2xl border border-border/70 bg-card hover:border-primary/40 transition-all shadow-2xs gap-2",
                        simpleQuantity > 0 && "border-primary/50 bg-primary/5"
                      )}
                    >
                      <div className="flex-1 min-w-0 pr-1">
                        <div className="flex items-center gap-1.5">
                          {typeof item.isVeg === 'boolean' && (
                            <span className={cn(
                              "w-2 h-2 rounded-full shrink-0",
                              isVeg ? "bg-emerald-500" : "bg-rose-500"
                            )} title={isVeg ? "Veg" : "Non-Veg"} />
                          )}
                          <p className="text-xs sm:text-sm font-bold text-foreground leading-snug line-clamp-1">
                            {item.name}
                          </p>
                        </div>
                        <p className="text-xs font-extrabold text-foreground mt-0.5">
                          {isCustomizable ? 'Starts ₹' : '₹'}
                          {startingPrice.toFixed(0)}
                        </p>
                        {typeof item.stock === 'number' && !isCustomizable && (vendor?.isInventory || vendor?.category === 'Bakery' || item.stock <= 5) && (
                          <p className={cn(
                            "text-[10px] font-bold mt-0.5",
                            item.stock <= 5 ? "text-destructive" : "text-amber-500"
                          )}>
                            {item.stock} left
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {isCustomizable ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7.5 rounded-full px-3 text-xs font-bold border-primary text-primary hover:bg-primary hover:text-primary-foreground transition-colors"
                            onClick={() => setCustomizingItem(item)}
                          >
                            Customize ▾
                          </Button>
                        ) : simpleQuantity > 0 ? (
                          <div className="flex items-center gap-1 bg-muted/80 p-0.5 rounded-full border border-border/60">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-6 w-6 rounded-full"
                              onClick={() => handleSimpleQuantityChange(item, -1)}
                            >
                              <Minus className="h-3 w-3" />
                            </Button>
                            <span className="w-5 text-center font-bold text-xs">{simpleQuantity}</span>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-6 w-6 rounded-full"
                              onClick={() => handleSimpleQuantityChange(item, 1)}
                            >
                              <Plus className="h-3 w-3" />
                            </Button>
                          </div>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7.5 rounded-full px-3 text-xs font-bold border-primary/40 text-primary hover:bg-primary hover:text-primary-foreground transition-colors"
                            onClick={() => handleSimpleQuantityChange(item, 1)}
                          >
                            + ADD
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                }) : (
                  <div className="text-center py-12 text-xs text-muted-foreground sm:col-span-2">
                    No dishes found matching your selection.
                  </div>
                )}
              </div>
            </ScrollArea>
          </div>

          {/* Bottom Floating Order Summary & Action Bar */}
          <DialogFooter className="p-3 sm:p-4 border-t border-border/50 bg-muted/20">
            <Collapsible className="w-full space-y-2">
              {selectedItems.length > 0 && (
                <div className="space-y-1.5 pb-1">
                  <div className="flex flex-wrap gap-1">
                    {POS_QUICK_NOTE_CHIPS.map((chip) => {
                      const isActive = posNotes
                        .split(',')
                        .map((p) => p.trim().toLowerCase())
                        .includes(chip.value.toLowerCase());
                      return (
                        <button
                          key={chip.value}
                          type="button"
                          onClick={() => setPosNotes(togglePosQuickNote(posNotes, chip.value, chip.conflictsWith))}
                          className={cn(
                            "px-2 py-0.5 rounded-full text-[10px] font-bold border transition-all cursor-pointer select-none",
                            isActive
                              ? "bg-primary text-primary-foreground border-primary shadow-2xs"
                              : "bg-card hover:bg-muted text-muted-foreground hover:text-foreground border-border/60"
                          )}
                        >
                          {chip.label}
                        </button>
                      );
                    })}
                  </div>
                  <Input
                    placeholder="Chef instructions (e.g., Less spicy, Serve starters first...)"
                    value={posNotes}
                    onChange={(e) => setPosNotes(e.target.value)}
                    className="h-8 text-xs rounded-xl bg-background border-border/70"
                  />
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <CollapsibleTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className={cn(
                      "flex items-center gap-2 text-xs font-bold rounded-full h-9",
                      selectedItems.length === 0 && "invisible"
                    )}
                  >
                    <ShoppingCart className="h-4 w-4 text-primary" />
                    <span>{selectedItems.reduce((acc, item) => acc + item.quantity, 0)} Items (₹{summaryTotal.toFixed(0)})</span>
                    <ChevronDown className="h-3.5 w-3.5" />
                  </Button>
                </CollapsibleTrigger>

                <Button
                  onClick={handleAddClick}
                  disabled={selectedItems.length === 0}
                  className="rounded-full text-xs font-extrabold h-9 px-5 bg-primary text-primary-foreground shadow-xs hover:bg-primary/90"
                >
                  Add to Table {summaryTotal > 0 && `(₹${summaryTotal.toFixed(0)})`}
                </Button>
              </div>

              <CollapsibleContent>
                <div className="p-3 border border-border/60 bg-card rounded-2xl max-h-40 overflow-y-auto space-y-1.5 shadow-xs">
                  <h4 className="text-xs font-bold text-foreground">Selected Items</h4>
                  <div className="space-y-1.5 text-xs">
                    {selectedItems.map(item => (
                      <div key={item.cartItemId} className="flex justify-between items-start border-b border-border/30 pb-1 last:border-0">
                        <div className="flex-1 min-w-0 pr-2">
                          <div className="font-bold text-foreground">{item.quantity}x {item.menuItem.name}</div>
                          {(() => {
                            const custText = getCustomizationsText({
                              customizations: item.menuItem.customizations,
                              customizationDetails: item.customizationDetails
                            });
                            return custText ? (
                              <div className="text-[10px] text-muted-foreground mt-0.5 italic">
                                {custText}
                              </div>
                            ) : null;
                          })()}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-bold text-xs">₹{(item.price * item.quantity).toFixed(0)}</span>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-5 w-5 rounded-full text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                            onClick={() => handleRemoveSelectedItem(item.cartItemId)}
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </CollapsibleContent>
            </Collapsible>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <OrderCustomizationSheet
        item={customizingItem}
        open={!!customizingItem}
        onOpenChange={(open) => !open && setCustomizingItem(null)}
        onAdd={(item, options, quantity) => {
          handleCustomizedAdd(item, options, quantity);
          setCustomizingItem(null);
        }}
        vendor={vendor}
        isDineIn={true}
      />
    </>
  );
};


const QrCodeDialog = ({ order, vendor, open, onOpenChange }: { order: Order | null, vendor?: Vendor | null, open: boolean, onOpenChange: (open: boolean) => void }) => {
  const [qrCodeUrl, setQrCodeUrl] = useState('');

  useEffect(() => {
    if (open && vendor?.upiId && order) {
      const cleanUpiId = vendor.upiId.trim();
      const orderIdentifier = order.displayId || order.orderId;
      const transactionNote = `Order ${orderIdentifier}`;
      const upiString = `upi://pay?pa=${cleanUpiId}&pn=${encodeURIComponent(vendor.shopName || vendor.name)}&am=${order.totalPrice.toFixed(2)}&cu=INR&tn=${encodeURIComponent(transactionNote)}`;
      QRCode.toDataURL(upiString, { width: 256 })
        .then(url => {
          setQrCodeUrl(url);
        })
        .catch(err => {
          console.error('QR code generation failed:', err);
        });
    }
    if (!open) {
      setQrCodeUrl(''); // Reset QR code on close
    }
  }, [open, order, vendor]);

  if (!open || !order || !vendor?.upiId) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xs sm:rounded-2xl z-[60]">
        <DialogHeader>
          <DialogTitle className="text-center">Scan to Pay</DialogTitle>
          <DialogDescription className="text-center">
            <span className="font-bold text-lg text-foreground">₹{order.totalPrice.toFixed(2)}</span><br />
            to {vendor.shopName}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center justify-center p-4 gap-4">
          {qrCodeUrl ? (
            <Image src={qrCodeUrl} alt={`QR Code for Order #${order.displayId || order.orderId}`} width={256} height={256} />
          ) : (
            <p>Generating QR code...</p>
          )}
          <p className="text-xs text-muted-foreground text-center">Long press the QR code on your phone to pay.</p>
        </div>
      </DialogContent>
    </Dialog>
  );
};

const BillViewDialog = ({
  order,
  vendor,
  open,
  onOpenChange,
  onComplete,
  onShowQrCode,
}: {
  order: Order | null;
  vendor?: Vendor | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onComplete: (orderId: string, takeAwayIdentifier?: string) => void;
  onShowQrCode: (order: Order) => void;
}) => {
  const [qrCodeUrl, setQrCodeUrl] = useState('');

  useEffect(() => {
    if (open && vendor?.upiId && order && order.totalPrice > 0) {
      const cleanUpiId = vendor.upiId.trim();
      const orderIdentifier = order.displayId || order.orderId;
      const transactionNote = `Order ${orderIdentifier}`;
      const upiString = `upi://pay?pa=${cleanUpiId}&pn=${encodeURIComponent(vendor.shopName || vendor.name)}&am=${order.totalPrice.toFixed(2)}&cu=INR&tn=${encodeURIComponent(transactionNote)}`;
      QRCode.toDataURL(upiString, { width: 220, margin: 1 })
        .then(url => {
          setQrCodeUrl(url);
        })
        .catch(err => {
          console.error('Bill QR code generation failed:', err);
        });
    } else {
      setQrCodeUrl('');
    }
  }, [open, order, vendor]);

  if (!order || !vendor) return null;

  const handleDownloadBill = () => {
    generateDineInBillPdf(order, vendor);
  };

  const handleShareBill = () => {
    shareDineInBillPdf(order, vendor);
  };

  const takeAwayIdentifier = order.customer.name.startsWith('Take Away') ? order.customer.name : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm sm:rounded-2xl max-h-[92vh] overflow-y-auto">
        <DialogHeader className="text-center">
          <DialogTitle className="font-bold text-lg">{vendor.shopName}</DialogTitle>
          {vendor.address && <DialogDescription className="text-xs">{vendor.address}</DialogDescription>}
          <Separator className="my-2" />
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Order: #{order.displayId}</span>
            <span>{format(new Date(order.createdAt), 'dd/MM/yy hh:mm a')}</span>
          </div>
          <div className="flex justify-between text-xs text-muted-foreground mt-0.5">
            <span>{takeAwayIdentifier ? "Waiting Duration:" : "Seated Duration:"}</span>
            <span className="font-bold text-foreground">
              {formatDurationSimple(order.createdAt)}
            </span>
          </div>
        </DialogHeader>

        <div className="max-h-48 overflow-y-auto pr-2">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b">
                <th className="text-left font-semibold pb-1 w-10">Qty</th>
                <th className="text-left font-semibold pb-1">Item</th>
                <th className="text-right font-semibold pb-1">Price</th>
              </tr>
            </thead>
            <tbody>
              {order.items.map((item, index) => {
                const custText = getCustomizationsText(item);
                return (
                  <tr key={index} className="border-b last:border-none">
                    <td className="py-1 text-center align-top">{item.quantity}</td>
                    <td className="py-1">
                      <div>{item.name}</div>
                      {custText && <div className="text-[10px] text-muted-foreground italic">{custText}</div>}
                    </td>
                    <td className="text-right align-top">₹{(item.price * item.quantity).toFixed(2)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <Separator className="my-2" />

        {(() => {
          const notesText = getOrderNotes(order.customNotes, order.vendorUsername);
          if (!notesText) return null;
          const noteSegments = notesText.split('|').map((s) => s.trim()).filter(Boolean);
          return (
            <div className="my-2 p-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs flex items-start gap-1.5">
              <MessageSquare className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1 space-y-1">
                <span className="font-bold text-[10px] uppercase tracking-wider block text-amber-700 dark:text-amber-400">Special Instructions</span>
                {noteSegments.length <= 1 ? (
                  <span className="text-foreground font-medium break-words block">{notesText}</span>
                ) : (
                  <div className="space-y-1">
                    {noteSegments.map((seg, i) => {
                      const match = seg.match(/^\[R(\d+)\]:\s*(.*)$/i);
                      const roundLabel = match ? `R${match[1]}` : i === 0 ? 'R1' : null;
                      const content = match ? match[2] : seg;
                      return (
                        <div key={i} className="flex items-start gap-1.5 leading-snug">
                          {roundLabel && (
                            <span className="text-[9px] font-extrabold px-1 rounded bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/30 shrink-0 mt-0.5">
                              {roundLabel}
                            </span>
                          )}
                          <span className="text-foreground font-medium break-words">{content}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        <div className="flex justify-between items-center font-bold text-lg py-1 border-t border-b">
          <span>TOTAL</span>
          <span className="text-primary font-black">₹{order.totalPrice.toFixed(2)}</span>
        </div>

        {/* UPI Payment Action */}
        {vendor?.upiId ? (
          <div className="my-2.5 flex items-center justify-between p-2.5 rounded-2xl bg-muted/40 border border-border/70">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-2 rounded-xl bg-primary/10 text-primary shrink-0">
                <QrCode className="h-4 w-4" />
              </div>
              <div className="text-left min-w-0">
                <p className="text-xs font-bold text-foreground">Pay QR</p>
                <p className="text-[10px] text-muted-foreground">GPay • PhonePe • Paytm • BHIM</p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onShowQrCode(order)}
              className="h-8 px-3 rounded-xl text-xs font-bold shrink-0 shadow-2xs hover:bg-primary hover:text-primary-foreground transition-colors"
            >
              <QrCode className="h-3.5 w-3.5 mr-1.5 text-primary" />
              Show QR
            </Button>
          </div>
        ) : null}

        <p className="text-xs text-center text-muted-foreground">Thank you for your visit!</p>

        <DialogFooter className="mt-2 flex-row justify-center gap-2">
          <Button
            onClick={handleDownloadBill}
            variant="outline"
            size="icon"
            title="Download PDF Bill"
            className="h-9 w-9 shrink-0 rounded-xl"
          >
            <Download className="h-4 w-4" />
          </Button>
          <Button
            onClick={handleShareBill}
            variant="outline"
            size="icon"
            title="Share Bill (PDF / WhatsApp)"
            className="h-9 w-9 shrink-0 rounded-xl text-emerald-600 border-emerald-500/30 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
          >
            <Share2 className="h-4 w-4" />
          </Button>
          <Button
            onClick={() => onComplete(order.orderId, takeAwayIdentifier)}
            className="w-full flex-1 text-white bg-gradient-to-r from-green-400 to-blue-500 hover:from-green-500 hover:to-blue-600 rounded-xl h-9"
          >
            <Check className="mr-2 h-4 w-4" />
            Complete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const CustomerOrderCard = ({
  order,
  vendor,
  onStatusChange,
  onShowQrCode,
}: {
  order: Order;
  vendor?: Vendor | null;
  onStatusChange: (order: Order, status: OrderStatus, reason?: string) => void;
  onShowQrCode: (order: Order) => void;
}) => {
  const { deliveryTeam } = useDelivery();
  const { assignDeliveryBoyToOrder } = useOrder();

  const getStatusOptions = (deliveryOption: Order['deliveryOption']): OrderStatus[] => {
    switch (deliveryOption) {
      case 'Self Pickup': return ['Order Placed', 'Accepted', 'Order Ready', 'Picked Up', 'Cancelled'];
      case 'Home Delivery':
      default:
        return ['Order Placed', 'Accepted', 'Processing', 'Out for Delivery', 'Delivered', 'Cancelled'];
    }
  }

  const isPickup = order.deliveryOption === 'Self Pickup';

  return (
    <Card className={cn(
      "rounded-2xl w-full transition-all border shadow-2xs",
      isPickup
        ? "border-purple-500/30 bg-purple-500/5 dark:bg-purple-950/10"
        : "border-orange-500/30 bg-orange-500/5 dark:bg-orange-950/10"
    )}>
      <CardHeader className="flex flex-row items-start justify-between gap-2 p-4 pb-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <CardTitle className="text-base sm:text-lg font-extrabold font-headline">Order #{order.displayId}</CardTitle>
            {isPickup ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold text-white bg-purple-600 shadow-2xs uppercase tracking-wider whitespace-nowrap">
                <ShoppingBag className="h-3 w-3" /> Self Pickup
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold text-white bg-orange-600 shadow-2xs uppercase tracking-wider whitespace-nowrap">
                <Bike className="h-3 w-3" /> Home Delivery
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">{format(new Date(order.createdAt), 'hh:mm a')}</p>
        </div>
        <p className="text-base sm:text-lg font-black text-primary shrink-0">₹{order.totalPrice.toFixed(2)}</p>
      </CardHeader>
      <CardContent className="p-4 pt-2">
        <div className="space-y-1.5 text-xs sm:text-sm">
          <div className="flex items-center gap-2">
            <User className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <span className="font-semibold text-foreground">{order.customer.name}</span>
          </div>
          {isPickup ? (
            <div className="flex items-center gap-2 text-purple-700 dark:text-purple-300 font-bold text-xs bg-purple-500/15 px-2.5 py-1.5 rounded-xl border border-purple-500/25 my-1">
              <ShoppingBag className="h-3.5 w-3.5 shrink-0" />
              <span>Counter Pickup (No Delivery Needed)</span>
            </div>
          ) : (
            <div className="flex items-start gap-2">
              <MapPin className="h-3.5 w-3.5 text-muted-foreground shrink-0 mt-0.5" />
              <span className="text-xs text-muted-foreground leading-tight break-words">{order.customer.address}</span>
            </div>
          )}
          <div className="flex items-center gap-2">
            <Phone className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <span className="text-xs font-medium text-foreground">{order.customer.contact}</span>
          </div>
        </div>
        <Separator className="my-3" />
        <div className="space-y-1">
          {order.items.map((item, index) => {
            const custText = getCustomizationsText(item);
            return (
              <div key={item.cartItemId || index} className="flex flex-col py-0.5 text-xs">
                <div className="flex justify-between items-center">
                  <span className="font-medium">{item.quantity}x {item.name}</span>
                  <span>₹{(item.price * item.quantity).toFixed(2)}</span>
                </div>
                {custText && (
                  <span className="text-[10px] text-muted-foreground pl-1 italic">
                    {custText}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {(() => {
          const notesText = getOrderNotes(order.customNotes, order.vendorUsername);
          if (!notesText) return null;
          return (
            <div className="mt-2.5 p-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-1.5 shadow-2xs">
              <MessageSquare className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <span className="font-extrabold text-[10px] uppercase tracking-wider block text-amber-700 dark:text-amber-300">Customer Note</span>
                <span className="break-words font-medium text-xs leading-tight">{notesText}</span>
              </div>
            </div>
          );
        })()}
      </CardContent>
      <CardFooter className="p-4 flex flex-col gap-2">
        <div className="flex w-full items-center gap-2">
          <Button variant="outline" size="icon" onClick={() => onShowQrCode(order)} disabled={!vendor?.upiId}>
            <QrCode className="h-4 w-4" />
          </Button>
          <Select
            value={order.status}
            onValueChange={(value: OrderStatus) => onStatusChange(order, value)}
          >
            <SelectTrigger className="w-full">
              <div className="flex items-center gap-2">
                <span className={cn('h-2 w-2 rounded-full', statusColors[order.status])} />
                <SelectValue />
              </div>
            </SelectTrigger>
            <SelectContent>
              {getStatusOptions(order.deliveryOption).map(status => (
                <SelectItem key={status} value={status}>
                  <div className="flex items-center gap-2">
                    <span className={cn('h-2 w-2 rounded-full', statusColors[status])} />
                    {status}
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {order.deliveryOption === 'Home Delivery' && (
          <Select
            value={order.assignedDeliveryBoyId}
            onValueChange={(deliveryBoyId: string) => assignDeliveryBoyToOrder(order.orderId, deliveryBoyId, deliveryTeam)}
            disabled={deliveryTeam.length === 0}
          >
            <SelectTrigger className="w-full">
              <div className="flex items-center gap-2 text-sm">
                <Package className="h-4 w-4" />
                <SelectValue placeholder="Assign Delivery" />
              </div>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="unassigned" disabled>Unassigned</SelectItem>
              {deliveryTeam.map(boy => (
                <SelectItem key={boy.id} value={boy.id}>{boy.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </CardFooter>
    </Card>
  )
}

const formatDurationSimple = (createdAt?: string) => {
  if (!createdAt) return '--';
  try {
    const createdTime = new Date(createdAt).getTime();
    if (isNaN(createdTime)) return '--';
    const totalMins = Math.max(0, Math.floor((Date.now() - createdTime) / 60000));
    const hours = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    if (totalMins < 1) return '< 1 min';
    if (hours === 0) return `${mins} min`;
    return `${hours}h ${mins}m`;
  } catch {
    return '--';
  }
};

const TableElapsedTimer = ({ createdAt, isTakeAway }: { createdAt: string; isTakeAway?: boolean }) => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 15000);
    return () => clearInterval(timer);
  }, []);

  const { elapsedMins, formattedDuration, formattedStartTime } = useMemo(() => {
    try {
      const createdTime = new Date(createdAt).getTime();
      if (isNaN(createdTime)) {
        return { elapsedMins: 0, formattedDuration: '--', formattedStartTime: '' };
      }
      const diffMs = Math.max(0, now - createdTime);
      const totalMins = Math.floor(diffMs / 60000);
      const hours = Math.floor(totalMins / 60);
      const mins = totalMins % 60;

      let formatted = '';
      if (totalMins < 1) {
        formatted = '< 1 min';
      } else if (hours === 0) {
        formatted = `${mins} min`;
      } else {
        formatted = `${hours}h ${mins}m`;
      }

      const startTimeStr = format(new Date(createdAt), 'h:mm a');

      return {
        elapsedMins: totalMins,
        formattedDuration: formatted,
        formattedStartTime: startTimeStr,
      };
    } catch {
      return { elapsedMins: 0, formattedDuration: '--', formattedStartTime: '' };
    }
  }, [createdAt, now]);

  const severityStyles = useMemo(() => {
    if (elapsedMins >= 90) {
      return {
        badge: "bg-red-500/15 border-red-500/35 text-red-800 dark:text-red-300 font-extrabold",
        clock: "text-red-600 dark:text-red-400 animate-pulse",
      };
    }
    if (elapsedMins >= 60) {
      return {
        badge: "bg-amber-500/15 border-amber-500/35 text-amber-900 dark:text-amber-200 font-bold",
        clock: "text-amber-600 dark:text-amber-400",
      };
    }
    if (elapsedMins >= 30) {
      return {
        badge: "bg-blue-500/10 border-blue-500/30 text-blue-800 dark:text-blue-300 font-semibold",
        clock: "text-blue-600 dark:text-blue-400",
      };
    }
    return {
      badge: "bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300 font-medium",
      clock: "text-emerald-600 dark:text-emerald-400",
    };
  }, [elapsedMins]);

  return (
    <div
      className={cn(
        "inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs border transition-colors shadow-2xs",
        severityStyles.badge
      )}
      title={formattedStartTime ? `Round 1 started at ${formattedStartTime}` : undefined}
    >
      <Clock className={cn("h-3 w-3 shrink-0", severityStyles.clock)} />
      <span>{isTakeAway ? "Waiting" : "Seated"} <strong>{formattedDuration}</strong></span>
    </div>
  );
};

const TransferTableDialog = ({
  open,
  onOpenChange,
  sourceTable,
  order,
  tableCount,
  tableOrders,
  onConfirmTransfer,
  isTransferring,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sourceTable: number | string | null;
  order: Order | null;
  tableCount: number;
  tableOrders: Record<string, Order | null>;
  onConfirmTransfer: (targetTable: string) => Promise<void>;
  isTransferring: boolean;
}) => {
  const [selectedTarget, setSelectedTarget] = useState<string>('');

  useEffect(() => {
    if (open) {
      setSelectedTarget('');
    }
  }, [open, sourceTable]);

  if (!open || !sourceTable || !order) return null;

  const vacantTablesCount = Array.from({ length: tableCount }, (_, i) => String(i + 1)).filter(
    (t) => t !== String(sourceTable) && !tableOrders[t]
  ).length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md rounded-3xl">
        <DialogHeader>
          <DialogTitle className="font-headline text-lg sm:text-xl flex items-center justify-center gap-2">
            <ArrowLeftRight className="h-5 w-5 text-primary" />
            <span>Move Table {sourceTable}</span>
          </DialogTitle>
          <DialogDescription className="text-center text-xs">
            Select a vacant table to move Order #{order.displayId || order.orderId?.slice(-6)} (₹{order.totalPrice.toFixed(0)}).
          </DialogDescription>
        </DialogHeader>

        <div className="py-3">
          {vacantTablesCount === 0 ? (
            <div className="text-center py-6 px-4 rounded-2xl bg-muted/40 border border-dashed border-border">
              <p className="text-xs font-bold text-foreground">No Vacant Tables Available</p>
              <p className="text-[11px] text-muted-foreground mt-1">
                All other tables are currently occupied. Complete or clear a table first to move this order.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-4 sm:grid-cols-5 gap-2.5 max-h-64 overflow-y-auto p-1">
              {Array.from({ length: tableCount }, (_, i) => i + 1).map((num) => {
                const tableStr = String(num);
                const isCurrent = tableStr === String(sourceTable);
                const isOccupied = Boolean(tableOrders[tableStr]) && !isCurrent;
                const isSelected = selectedTarget === tableStr;
                const isDisabled = isCurrent || isOccupied || isTransferring;

                return (
                  <Button
                    key={num}
                    type="button"
                    disabled={isDisabled}
                    variant={isSelected ? 'default' : isCurrent || isOccupied ? 'secondary' : 'outline'}
                    className={cn(
                      "h-14 text-sm font-extrabold rounded-2xl flex flex-col items-center justify-center transition-all relative p-1",
                      isSelected && "shadow-md scale-105 border-primary ring-2 ring-primary/30",
                      isCurrent && "opacity-70 cursor-not-allowed border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                      isOccupied && "opacity-45 cursor-not-allowed bg-muted/60 border-dashed text-muted-foreground",
                      !isDisabled && !isSelected && "border-emerald-500/40 bg-emerald-500/5 hover:bg-emerald-500/15 hover:border-emerald-500 text-foreground"
                    )}
                    onClick={() => {
                      if (!isDisabled) setSelectedTarget(tableStr);
                    }}
                  >
                    <span className="text-xs font-black">T{num}</span>
                    <span
                      className={cn(
                        "text-[9px] font-bold uppercase tracking-wider scale-90",
                        isSelected
                          ? "text-primary-foreground"
                          : isCurrent
                          ? "text-amber-600 dark:text-amber-400"
                          : isOccupied
                          ? "text-rose-500"
                          : "text-emerald-600 dark:text-emerald-400"
                      )}
                    >
                      {isCurrent ? 'Current' : isOccupied ? 'Busy' : 'Vacant'}
                    </span>
                  </Button>
                );
              })}
            </div>
          )}
        </div>

        <DialogFooter className="flex-row gap-2 sm:justify-end">
          <Button
            type="button"
            variant="outline"
            className="flex-1 sm:flex-initial rounded-full text-xs font-bold h-9"
            onClick={() => onOpenChange(false)}
            disabled={isTransferring}
          >
            Cancel
          </Button>
          <Button
            type="button"
            className="flex-1 sm:flex-initial rounded-full text-xs font-extrabold h-9 px-5"
            disabled={!selectedTarget || isTransferring}
            onClick={() => selectedTarget && onConfirmTransfer(selectedTarget)}
          >
            {isTransferring ? (
              <>
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                Moving...
              </>
            ) : selectedTarget ? (
              `Move to Table ${selectedTarget}`
            ) : (
              'Select a Table'
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const TableCard = ({
  tableNumber,
  order,
  isAlerted,
  alertInfo,
  onDismissAlert,
  onAddItem,
  onViewBill,
  onShowQrCode,
  onTransferTable,
  onItemQuantityChange,
  onRemoveItem,
  onToggleItemServed,
  onAcceptOrder,
  onMarkAllServed,
}: {
  tableNumber: number | string;
  order: Order | null;
  isAlerted?: boolean;
  alertInfo?: { round: number; timestamp: number };
  onDismissAlert?: () => void;
  onAddItem: (tableIdentifier: number | string) => void;
  onViewBill: (order: Order) => void;
  onShowQrCode: (order: Order) => void;
  onTransferTable?: (sourceTable: number | string, order: Order) => void;
  onItemQuantityChange: (orderId: string, cartItemId: string, change: number) => void;
  onRemoveItem: (orderId: string, cartItemId: string) => void;
  onToggleItemServed?: (orderId: string, cartItemId: string, served: boolean) => void;
  onAcceptOrder?: (orderId: string) => void;
  onMarkAllServed?: (orderId: string) => void;
}) => {
  const isOccupied = !!order;
  const total = order?.totalPrice || 0;
  const isTakeAway = typeof tableNumber === 'string' && tableNumber.startsWith('Take Away');
  const hasUnservedItems = isOccupied && order.items.some(i => !i.served);
  const shouldShowAlert = isOccupied && isAlerted;

  return (
    <Card className={cn(
      "w-full h-auto flex flex-col justify-between rounded-2xl transition-all shadow-xs border bg-card overflow-hidden",
      shouldShowAlert
        ? "border-amber-500 shadow-xl ring-4 ring-amber-400/80 animate-pulse bg-amber-500/5 dark:bg-amber-950/20"
        : isTakeAway
        ? (isOccupied ? "border-purple-500/50 shadow-xs" : "border-purple-500/30 hover:border-purple-500/50 shadow-xs")
        : isOccupied
        ? "border-red-500/40 shadow-xs"
        : "border-emerald-500/30 hover:border-emerald-500/50 shadow-xs"
    )}>
      {/* Card Header - Purple for Takeaway, Red for Occupied Dine-in, Soft Green for Available Dine-in */}
      <CardHeader className={cn(
        "p-3 border-b flex flex-row items-center justify-between gap-2 transition-colors whitespace-nowrap",
        shouldShowAlert
          ? "bg-amber-500 text-amber-950 border-amber-600 font-extrabold"
          : isTakeAway
          ? (isOccupied ? "bg-purple-600 text-white border-purple-700 dark:bg-purple-600" : "bg-purple-500 text-white border-purple-600 dark:bg-purple-600")
          : isOccupied
          ? "bg-red-500 text-white border-red-600 dark:bg-red-600"
          : "bg-emerald-500 text-white border-emerald-600 dark:bg-emerald-600"
      )}>
        <div className="flex items-center gap-1.5 min-w-0 shrink-0">
          {isTakeAway ? (
            <Package className="h-4 w-4 text-white shrink-0" />
          ) : (
            <Utensils className="h-4 w-4 text-white shrink-0" />
          )}
          <span className="text-sm font-bold font-headline text-white shrink-0">
            {typeof tableNumber === 'number' ? `Table ${tableNumber}` : tableNumber}
          </span>
          {shouldShowAlert ? (
            <span className="text-[10px] bg-amber-300 text-amber-950 px-2 py-0.5 rounded-full font-black animate-bounce shadow-md uppercase tracking-wider whitespace-nowrap shrink-0">
              ⚡ R{alertInfo?.round || 2} Added!
            </span>
          ) : order?.orderRound && order.orderRound > 1 ? (
            <span className="text-[10px] bg-white/25 text-white px-1.5 py-0.2 rounded-full font-extrabold shrink-0">
              R{order.orderRound}
            </span>
          ) : null}
        </div>

        {isOccupied ? (
          <div className="flex items-center gap-1.5 shrink-0">
            {order.locationVerified === true && (
              <span
                title={order.locationDistanceMeters ? `Diner verified at table (<${formatLocationDistance(order.locationDistanceMeters)})` : "Diner location verified within 300m"}
                className="text-[9px] bg-emerald-500/30 text-emerald-100 border border-emerald-400/40 px-1.5 py-0.5 rounded-full font-bold whitespace-nowrap shrink-0"
              >
                📍 Verified
              </span>
            )}
            {order.locationVerified === false && (() => {
              const distStr = formatLocationDistance(order.locationDistanceMeters);
              if (order.locationReason === 'out_of_range') {
                return (
                  <span
                    title={`ALERT: Diner is ~${distStr || 'far'} away. Possible off-premise spoof order! Verify customer is seated at Table.`}
                    className="text-[9px] bg-rose-500 text-white font-black px-1.5 py-0.5 rounded-full whitespace-nowrap shrink-0 shadow-xs animate-pulse"
                  >
                    🚨 Away ({distStr || '>300m'})
                  </span>
                );
              }
              if (order.locationReason === 'permission_denied') {
                return (
                  <span
                    title="Diner denied browser GPS permission. Confirm guest is present at table."
                    className="text-[9px] bg-amber-300 text-amber-950 font-black px-1.5 py-0.5 rounded-full whitespace-nowrap shrink-0"
                  >
                    📍 GPS Denied
                  </span>
                );
              }
              if (order.locationReason === 'timeout') {
                return (
                  <span
                    title="GPS signal timed out. Confirm guest is present at table."
                    className="text-[9px] bg-amber-300 text-amber-950 font-black px-1.5 py-0.5 rounded-full whitespace-nowrap shrink-0"
                  >
                    ⏳ GPS Timeout
                  </span>
                );
              }
              return (
                <span
                  title="Diner location unverified - please confirm diner presence at table"
                  className="text-[9px] bg-amber-300 text-amber-950 px-1.5 py-0.5 rounded-full font-extrabold whitespace-nowrap shrink-0"
                >
                  ⚠️ Unverified
                </span>
              );
            })()}
            <span className="text-sm font-black text-white shrink-0">₹{total.toFixed(0)}</span>
          </div>
        ) : (
          <span className={cn(
            "inline-flex items-center gap-1 text-[10px] font-extrabold bg-white/95 px-2 py-0.5 rounded-full shadow-2xs uppercase tracking-wider",
            isTakeAway ? "text-purple-800" : "text-emerald-800"
          )}>
            {isTakeAway ? "Takeaway" : "Available"}
          </span>
        )}
      </CardHeader>

      {/* Table Seating Elapsed Time (Live since Round 1 started) */}
      {isOccupied && order.createdAt && (
        <div className="px-3 py-1.5 bg-muted/40 border-b border-border/60 flex items-center justify-between gap-2 text-xs">
          <TableElapsedTimer createdAt={order.createdAt} isTakeAway={isTakeAway} />
          <div className="flex items-center gap-1.5 shrink-0">
            {order.orderRound && order.orderRound > 1 ? (
              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 shadow-2xs">
                Round {order.orderRound}
              </span>
            ) : (
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-background/80 text-muted-foreground border border-border/60 shadow-2xs">
                Round 1
              </span>
            )}
          </div>
        </div>
      )}

      {/* Card Content */}
      <CardContent className="p-3.5 flex-grow flex flex-col justify-center min-h-[100px]">
        {isOccupied && order.locationReason === 'out_of_range' && (
          <div className="mb-2.5 p-2 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-950 dark:text-rose-200 text-xs font-bold flex items-center gap-2 shadow-2xs">
            <span className="h-2 w-2 rounded-full bg-rose-500 animate-ping shrink-0" />
            <span>⚠️ Away Alert: Placed ~{formatLocationDistance(order.locationDistanceMeters) || 'far'} away from restaurant!</span>
          </div>
        )}
        {shouldShowAlert && (
          <div className="mb-2.5 p-2 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-900 dark:text-amber-200 text-xs font-bold flex items-center justify-between shadow-2xs">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-amber-500 animate-ping shrink-0" />
              <span>Round {alertInfo?.round || 2} items added just now!</span>
            </span>
            {onDismissAlert && (
              <button
                type="button"
                className="text-[10px] text-amber-800 dark:text-amber-300 hover:underline ml-2 shrink-0 font-extrabold"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismissAlert();
                }}
              >
                Dismiss
              </button>
            )}
          </div>
        )}
        {isOccupied && order.items.length > 0 ? (
          <div className="text-xs text-muted-foreground space-y-1 w-full">
            {order.items.map((item, index) => {
              const custText = getCustomizationsText(item);
              return (
                <div key={item.cartItemId || index} className="py-1.5 border-b last:border-b-0 border-border/40">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-1.5 min-w-0 flex-1 pr-1">
                      {onToggleItemServed && (
                        <button
                          type="button"
                          onClick={() => onToggleItemServed((item as any).orderId || order.orderId, item.cartItemId, !item.served)}
                          className={cn(
                            "mt-0.5 h-4 w-4 rounded flex items-center justify-center border transition-all shrink-0",
                            item.served ? "bg-emerald-500 border-emerald-600 text-white" : "border-border hover:border-emerald-500"
                          )}
                          title={item.served ? "Mark as unserved" : "Mark as served"}
                        >
                          {item.served && <Check className="h-3 w-3 stroke-[3]" />}
                        </button>
                      )}
                      <div className="min-w-0 flex-1">
                        <span className={cn(
                          "font-bold text-xs leading-snug break-words",
                          item.served ? "line-through text-muted-foreground" : "text-foreground"
                        )}>
                          {item.quantity}x {item.name}
                        </span>
                        {item.round && item.round > 1 && (
                          <span className="ml-1 text-[9px] font-bold px-1 rounded bg-muted text-muted-foreground border">
                            R{item.round}
                          </span>
                        )}
                        {custText && (
                          <p className="text-[10px] text-muted-foreground italic leading-tight mt-0.5">
                            {custText}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0 mt-0.5">
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-5 w-5 rounded-full text-muted-foreground hover:text-foreground"
                        onClick={() => onItemQuantityChange((item as any).orderId || order.orderId, item.cartItemId, -1)}
                      >
                        <Minus className="h-2.5 w-2.5" />
                      </Button>
                      <span className="w-4 text-center font-bold text-foreground text-xs">{item.quantity}</span>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-5 w-5 rounded-full text-muted-foreground hover:text-foreground"
                        onClick={() => onItemQuantityChange((item as any).orderId || order.orderId, item.cartItemId, 1)}
                      >
                        <Plus className="h-2.5 w-2.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-5 w-5 rounded-full text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                        onClick={() => onRemoveItem((item as any).orderId || order.orderId, item.cartItemId)}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : !isTakeAway ? (
          <div className="text-center py-4 space-y-1 text-muted-foreground">
            <p className="text-xs font-semibold">Vacant</p>
            <p className="text-[10px]">Ready for seating</p>
          </div>
        ) : (
          <div className="text-center py-4 space-y-1 text-muted-foreground">
            <p className="text-xs font-semibold">Takeaway Counter</p>
            <p className="text-[10px]">Over-the-counter orders</p>
          </div>
        )}

        {isOccupied && (() => {
          const notesText = getOrderNotes(order.customNotes, order.vendorUsername);
          if (!notesText) return null;
          const noteSegments = notesText.split('|').map((s) => s.trim()).filter(Boolean);
          return (
            <div className="mt-2.5 p-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-1.5 shadow-2xs">
              <MessageSquare className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1 space-y-1">
                <span className="font-extrabold text-[10px] uppercase tracking-wider block text-amber-700 dark:text-amber-300">Chef Instructions</span>
                {noteSegments.length <= 1 ? (
                  <span className="break-words font-medium text-xs leading-tight block">{notesText}</span>
                ) : (
                  <div className="space-y-1">
                    {noteSegments.map((seg, i) => {
                      const match = seg.match(/^\[R(\d+)\]:\s*(.*)$/i);
                      const roundLabel = match ? `R${match[1]}` : i === 0 ? 'R1' : null;
                      const content = match ? match[2] : seg;
                      return (
                        <div key={i} className="flex items-start gap-1 leading-tight">
                          {roundLabel && (
                            <span className="text-[9px] font-extrabold px-1 rounded bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/30 shrink-0 mt-0.5">
                              {roundLabel}
                            </span>
                          )}
                          <span className="break-words font-medium text-xs">{content}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })()}
      </CardContent>

      {/* New Order Acceptance Banner (Round 1 Unpaid) */}
      {isOccupied && order.status === 'Order Placed' && onAcceptOrder && (
        <div className="p-2 bg-amber-500/10 border-t border-amber-500/20 flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400">
            ⏳ Placed from Phone
          </span>
          <Button
            size="sm"
            className="h-6 text-[10px] font-bold rounded-full bg-amber-600 hover:bg-amber-700 text-white px-2.5"
            onClick={() => onAcceptOrder(order.orderId)}
          >
            Accept & Cook
          </Button>
        </div>
      )}

      {/* Card Footer */}
      <CardFooter className="p-2.5 bg-muted/10 border-t border-border/50 flex flex-wrap items-center gap-2">
        <Button
          className={cn(
            "flex-1 rounded-full text-xs font-bold h-8 shadow-xs",
            !isOccupied && "bg-card hover:bg-muted text-foreground border border-border/70"
          )}
          variant={isOccupied ? "outline" : "outline"}
          size="sm"
          onClick={() => onAddItem(tableNumber)}
        >
          <PlusCircle className="mr-1.5 h-3.5 w-3.5" />
          {isOccupied ? "Add Item" : "Seat Table"}
        </Button>
        {isOccupied && (
          <>
            {hasUnservedItems && onMarkAllServed && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 px-2 rounded-full text-[11px] font-bold text-emerald-600 border-emerald-500/30 hover:bg-emerald-500/10"
                onClick={() => onMarkAllServed(order.orderId)}
                title="Mark all dishes served"
              >
                <Check className="h-3 w-3 mr-1" /> All Served
              </Button>
            )}
            {!isTakeAway && onTransferTable && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 px-2.5 rounded-full text-xs font-bold shrink-0 text-foreground"
                onClick={() => onTransferTable(tableNumber, order)}
                title="Move / Transfer to another vacant table"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-2.5 rounded-full text-xs font-bold shrink-0 text-foreground"
              onClick={() => onShowQrCode(order)}
              title="Show QR Code"
            >
              <QrCode className="h-3.5 w-3.5" />
            </Button>
            <Button
              className="flex-1 rounded-full text-xs font-bold h-8 bg-primary text-primary-foreground shadow-xs hover:bg-primary/90"
              size="sm"
              onClick={() => onViewBill(order)}
            >
              <IndianRupee className="mr-1 h-3.5 w-3.5" />
              Bill
            </Button>
          </>
        )}
      </CardFooter>
    </Card>
  );
};


export default function TableViewPage() {
  const params = useParams();
  const router = useRouter();
  const identifier = params.username as string;

  const { vendor: loggedInVendor, isAuthLoading: isVendorLoading, vendors, fetchAllVendors } = useVendor();
  const { addOrder, addRoundToOrder, updateOrderItems, updateOrderStatus, removeOrder, toggleItemServed, transferOrderTable } = useOrder();
  const { toast } = useToast();

  const [vendorMenuItems, setVendorMenuItems] = useState<MenuItem[]>([]);
  const [allVendorOrders, setAllVendorOrders] = useState<Order[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [billOrder, setBillOrder] = useState<Order | null>(null);
  const [qrCodeOrder, setQrCodeOrder] = useState<Order | null>(null);
  const [addItemDialogState, setAddItemDialogState] = useState<{ open: boolean; tableNumber: number | string | null }>({ open: false, tableNumber: null });
  const [transferDialogState, setTransferDialogState] = useState<{ open: boolean; sourceTable: number | string | null; order: Order | null }>({
    open: false,
    sourceTable: null,
    order: null,
  });
  const [isTransferringTable, setIsTransferringTable] = useState(false);

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [customerOrderToCancel, setCustomerOrderToCancel] = useState<Order | null>(null);
  const [stockAlertMessage, setStockAlertMessage] = useState<string | null>(null);
  const [todaysSales, setTodaysSales] = useState<number | null>(null);
  const [isFetchingSales, setIsFetchingSales] = useState(false);

  const vendor = useMemo(() => {
    return vendors.find(v => v.slug === identifier || v.username === identifier);
  }, [identifier, vendors]);

  const isPageVendorOwner = useMemo(() => {
    return loggedInVendor && vendor && loggedInVendor.username === vendor.username;
  }, [loggedInVendor, vendor]);

  useEffect(() => {
    if (vendors.length === 0) {
      fetchAllVendors();
    }
  }, [vendors, fetchAllVendors]);

  useEffect(() => {
    if (!isVendorLoading && !isPageVendorOwner) {
      const redirectUrl = encodeURIComponent(window.location.pathname);
      router.replace(`/admin/login?redirectUrl=${redirectUrl}`);
    }
  }, [isVendorLoading, isPageVendorOwner, router]);

  useEffect(() => {
    if (!vendor) {
      if (vendors.length > 0) setIsLoading(false);
      return;
    }

    setIsLoading(true);

    const menuQuery = query(collection(db, 'menuItems'), where('vendorUsername', '==', vendor.username));
    const menuUnsubscribe = onSnapshot(menuQuery, (snapshot) => {
      const items = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as MenuItem));
      setVendorMenuItems(items);
    });

    const ordersQuery = query(collection(db, 'orders'), where('vendorUsername', '==', vendor.username));
    const ordersUnsubscribe = onSnapshot(ordersQuery, (snapshot) => {
      const fetchedOrders = snapshot.docs.map(doc => ({ orderId: doc.id, ...doc.data() } as Order));
      setAllVendorOrders(fetchedOrders);
      setIsLoading(false);
    }, (error) => {
      console.error("Error fetching orders:", error);
      toast({ title: 'Error', description: 'Could not fetch order data.', variant: 'destructive' });
      setIsLoading(false);
    });

    return () => {
      menuUnsubscribe();
      ordersUnsubscribe();
    };
  }, [vendor, vendors.length, toast]);

  const activeDineInOrders = useMemo(() => {
    if (!vendor) return [];
    return allVendorOrders.filter(o =>
      o.vendorUsername === vendor.username &&
      (o.deliveryOption === 'Dine-In' || o.deliveryOption === 'Self Pickup') &&
      o.status !== 'Delivered' && o.status !== 'Picked Up' &&
      o.status !== 'Cancelled'
    );
  }, [allVendorOrders, vendor]);

  const activeCustomerOrders = useMemo(() => {
    if (!vendor) return [];
    return allVendorOrders
      .filter(o =>
        o.vendorUsername === vendor.username &&
        (o.deliveryOption === 'Home Delivery' || (o.deliveryOption === 'Self Pickup' && !o.customer.name.startsWith("Take Away"))) &&
        o.status !== 'Delivered' && o.status !== 'Picked Up' && o.status !== 'Cancelled'
      )
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }, [allVendorOrders, vendor]);

  const handleFetchTodaysSales = () => {
    if (!vendor) return;
    setIsFetchingSales(true);
    const completedToday = allVendorOrders.filter(o => {
      if (o.vendorUsername !== vendor.username) return false;
      if (o.status !== 'Delivered' && o.status !== 'Picked Up') return false;
      try {
        return isToday(parseISO(o.createdAt));
      } catch (e) {
        return false;
      }
    });
    const total = completedToday.reduce((sum, order) => sum + order.totalPrice, 0);
    setTimeout(() => { // Simulate fetch time
      setTodaysSales(total);
      setIsFetchingSales(false);
    }, 500);
  };

  const prevCustomerOrderCount = useRef(activeCustomerOrders.length);

  useEffect(() => {
    if (activeCustomerOrders.length > prevCustomerOrderCount.current) {
      playSound();
      setIsDrawerOpen(true);
    }
    prevCustomerOrderCount.current = activeCustomerOrders.length;
  }, [activeCustomerOrders]);

  const [recentlyAlertedTables, setRecentlyAlertedTables] = useState<Record<string, { round: number, timestamp: number }>>({});
  const prevDineInSnapshots = useRef<Record<string, { round: number, itemCount: number }>>({});
  const isFirstDineInRender = useRef(true);

  // Helper to extract canonical table identifier matching TableCard props ("1", "2", ... or "Take Away")
  const getTableIdentifier = (o: Order) => {
    if (o.tableId) return String(o.tableId);
    const match = o.customer?.name?.match(/Table\s+(\d+)/i);
    if (match) return match[1];
    return o.customer?.name || o.orderId;
  };

  useEffect(() => {
    // 1. Do not trigger alerts while initial data is still loading
    if (isLoading) return;

    // 2. Initial mount after data loads: seed snapshot from Firestore so existing orders do not trigger false alerts
    if (isFirstDineInRender.current) {
      const initialMap: Record<string, { round: number, itemCount: number }> = {};
      activeDineInOrders.forEach(o => {
        const tableKey = getTableIdentifier(o);
        initialMap[tableKey] = {
          round: o.orderRound || 1,
          itemCount: o.items?.length || 0,
        };
      });
      prevDineInSnapshots.current = initialMap;
      isFirstDineInRender.current = false;
      return;
    }

    const currentMap: Record<string, { round: number, itemCount: number }> = {};
    const alerted: Record<string, { round: number, timestamp: number }> = {};

    activeDineInOrders.forEach(o => {
      const tableKey = getTableIdentifier(o);
      const prev = prevDineInSnapshots.current[tableKey];
      const currentRound = o.orderRound || 1;
      const currentItemsCount = o.items?.length || 0;

      if (!prev) {
        // Brand new table order placed from customer's phone!
        playSound();
        const tableName = tableKey === 'Take Away' ? 'Take Away' : `Table ${tableKey}`;
        toast({
          title: `🍽️ New Order: ${tableName}!`,
          description: `${currentItemsCount} dish(es) placed from customer's phone.`,
        });
        if (tableKey) {
          alerted[tableKey] = { round: currentRound, timestamp: Date.now() };
        }
      } else if (currentRound > prev.round || currentItemsCount > prev.itemCount) {
        // Round 2, Round 3, etc. added on this table!
        playSound();
        const tableName = tableKey === 'Take Away' ? 'Take Away' : `Table ${tableKey}`;
        const newItemsAdded = Math.max(1, currentItemsCount - prev.itemCount);
        toast({
          title: `⚡ Round ${currentRound} Added: ${tableName}!`,
          description: `${newItemsAdded} new dish(es) sent to kitchen.`,
        });
        if (tableKey) {
          alerted[tableKey] = { round: currentRound, timestamp: Date.now() };
        }
      }

      currentMap[tableKey] = {
        round: currentRound,
        itemCount: currentItemsCount,
      };
    });

    // CRITICAL: Always update snapshot so subsequent renders compare against latest state
    prevDineInSnapshots.current = currentMap;

    // 3. Immediately purge any alerted table that is no longer occupied (e.g. after bill is complete)
    const activeTableKeys = new Set(
      activeDineInOrders.flatMap(o => [
        getTableIdentifier(o),
        String(o.tableId || ''),
        o.customer?.name || '',
      ]).filter(Boolean)
    );

    setRecentlyAlertedTables(prev => {
      const updated: Record<string, { round: number, timestamp: number }> = {};
      Object.entries(prev).forEach(([key, val]) => {
        if (activeTableKeys.has(key)) {
          updated[key] = val;
        }
      });
      return { ...updated, ...alerted };
    });

    if (Object.keys(alerted).length > 0) {
      const timer = setTimeout(() => {
        setRecentlyAlertedTables(prev => {
          const updated = { ...prev };
          Object.keys(alerted).forEach(k => delete updated[k]);
          return updated;
        });
      }, 25000);
      return () => clearTimeout(timer);
    }
  }, [activeDineInOrders, isLoading, toast]);

  const handleDismissAlert = (tableIdentifier: string) => {
    setRecentlyAlertedTables(prev => {
      const updated = { ...prev };
      delete updated[tableIdentifier];
      return updated;
    });
  };

  const tableOrders = useMemo(() => {
    if (!vendor) return {};
    const tables: Record<string, Order | null> = {};
    const tableCount = vendor.dineInTables || 0;
    const takeAwayIdentifiers = ['Take Away'];

    for (let i = 1; i <= tableCount; i++) {
      const matchingOrders = activeDineInOrders.filter(o => o.tableId === String(i) || o.customer?.name === `Table ${i}`);
      if (matchingOrders.length === 0) {
        tables[String(i)] = null;
      } else if (matchingOrders.length === 1) {
        tables[String(i)] = matchingOrders[0];
      } else {
        const primaryOrder = matchingOrders[0];
        const combinedItems = matchingOrders.flatMap(o => (o.items || []).map(it => ({ ...it, orderId: o.orderId })));
        const combinedTotal = matchingOrders.reduce((sum, o) => sum + (o.totalPrice || 0), 0);
        const maxRound = Math.max(...matchingOrders.map(o => o.orderRound || 1));
        const earliestOrder = matchingOrders.reduce((prev, curr) => {
          return new Date(curr.createdAt).getTime() < new Date(prev.createdAt).getTime() ? curr : prev;
        }, matchingOrders[0]);
        tables[String(i)] = {
          ...primaryOrder,
          createdAt: earliestOrder?.createdAt || primaryOrder.createdAt,
          items: combinedItems,
          totalPrice: combinedTotal,
          orderRound: maxRound,
          _mergedOrderIds: matchingOrders.map(o => o.orderId),
        } as any;
      }
    }
    for (const id of takeAwayIdentifiers) {
      const matchingOrders = activeDineInOrders.filter(o => o.customer?.name === id || o.tableId === id);
      if (matchingOrders.length === 0) {
        tables[id] = null;
      } else if (matchingOrders.length === 1) {
        tables[id] = matchingOrders[0];
      } else {
        const primaryOrder = matchingOrders[0];
        const combinedItems = matchingOrders.flatMap(o => (o.items || []).map(it => ({ ...it, orderId: o.orderId })));
        const combinedTotal = matchingOrders.reduce((sum, o) => sum + (o.totalPrice || 0), 0);
        const maxRound = Math.max(...matchingOrders.map(o => o.orderRound || 1));
        const earliestOrder = matchingOrders.reduce((prev, curr) => {
          return new Date(curr.createdAt).getTime() < new Date(prev.createdAt).getTime() ? curr : prev;
        }, matchingOrders[0]);
        tables[id] = {
          ...primaryOrder,
          createdAt: earliestOrder?.createdAt || primaryOrder.createdAt,
          items: combinedItems,
          totalPrice: combinedTotal,
          orderRound: maxRound,
          _mergedOrderIds: matchingOrders.map(o => o.orderId),
        } as any;
      }
    }
    return tables;
  }, [activeDineInOrders, vendor]);

  const vendorCategories = useMemo(() => {
    const inStockItems = vendorMenuItems.filter(item => isItemInStock(item, vendor?.isInventory));
    const cats = new Set(inStockItems.map(item => item.category).filter(Boolean));
    return Array.from(cats);
  }, [vendorMenuItems, vendor]);

  const tableCount = vendor?.dineInTables || 0;
  const takeAwayTables = useMemo(() => ['Take Away'], []);

  const { availableCount, occupiedCount, activeDiningTotal } = useMemo(() => {
    let available = 0;
    let occupied = 0;
    let total = 0;

    for (let i = 1; i <= tableCount; i++) {
      const order = tableOrders[String(i)];
      if (order) {
        occupied++;
        total += order.totalPrice || 0;
      } else {
        available++;
      }
    }
    return { availableCount: available, occupiedCount: occupied, activeDiningTotal: total };
  }, [tableCount, tableOrders]);

  const handleOpenAddItemDialog = (tableIdentifier: number | string) => {
    setAddItemDialogState({ open: true, tableNumber: tableIdentifier });
  };

  const handleOpenTransferDialog = (sourceTable: number | string, order: Order) => {
    setTransferDialogState({ open: true, sourceTable, order });
  };

  const handleConfirmTransferTable = async (targetTable: string) => {
    const { sourceTable, order } = transferDialogState;
    if (!sourceTable || !order) return;

    const sourceKey = String(sourceTable);
    const targetKey = String(targetTable);
    if (sourceKey === targetKey) return;

    if (tableOrders[targetKey]) {
      toast({
        title: `Table ${targetKey} is Occupied`,
        description: 'Please select a vacant table.',
        variant: 'destructive',
      });
      return;
    }

    setIsTransferringTable(true);
    try {
      // Seed snapshot for targetKey before Firestore listener fires so it doesn't trigger a false "New Order" chime
      const existingSnap = prevDineInSnapshots.current[sourceKey] || {
        round: order.orderRound || 1,
        itemCount: order.items?.length || 0,
      };
      prevDineInSnapshots.current[targetKey] = existingSnap;
      delete prevDineInSnapshots.current[sourceKey];

      const mergedIds = (order as any)._mergedOrderIds as string[] | undefined;
      const orderIdsToMove = mergedIds && mergedIds.length > 0 ? mergedIds : [order.orderId];

      await transferOrderTable(orderIdsToMove, targetKey);

      setRecentlyAlertedTables((prev) => {
        const updated = { ...prev };
        if (updated[sourceKey]) {
          updated[targetKey] = updated[sourceKey];
          delete updated[sourceKey];
        }
        return updated;
      });

      setTransferDialogState({ open: false, sourceTable: null, order: null });
    } catch {
      // Error toast is already handled inside transferOrderTable
    } finally {
      setIsTransferringTable(false);
    }
  };

  const handleToggleItemServed = async (orderId: string, cartItemId: string, served: boolean) => {
    try {
      await toggleItemServed(orderId, cartItemId, served);
      toast({ title: served ? "Dish Marked Served ✅" : "Dish Marked Pending" });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  const handleAcceptOrder = async (orderId: string) => {
    try {
      await updateOrderStatus(orderId, 'Processing');
      toast({ title: "Order Accepted", description: "Kitchen status updated to Cooking." });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  const handleMarkAllServed = async (orderId: string) => {
    try {
      const tableOrder = Object.values(tableOrders).find(o => o && (o.orderId === orderId || (o as any)._mergedOrderIds?.includes(orderId)));
      const mergedIds = (tableOrder as any)?._mergedOrderIds as string[] | undefined;
      const targetIds = mergedIds && mergedIds.length > 0 ? mergedIds : [orderId];

      for (const tId of targetIds) {
        const order = activeDineInOrders.find(o => o.orderId === tId);
        if (order) {
          const updatedItems = order.items.map(item => ({ ...item, served: true, servedAt: new Date().toISOString() }));
          await updateOrderItems(tId, updatedItems);
        }
      }
      toast({ title: "All Dishes Served ✅" });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  const handleItemQuantityChange = async (orderId: string, cartItemId: string, change: number) => {
    const order = activeDineInOrders.find(o => o.orderId === orderId);
    if (!order) return;

    const newItems = order.items.map(item => {
      if (item.cartItemId === cartItemId) {
        return { ...item, quantity: Math.max(0, item.quantity + change) };
      }
      return item;
    }).filter(item => item.quantity > 0);

    try {
      if (newItems.length > 0) {
        await updateOrderItems(orderId, newItems);
      } else {
        await updateOrderStatus(orderId, 'Cancelled', 'Vendor cleared all items from the table.');
      }
    } catch (e: any) {
      if (/not enough stock|out of stock|no longer available|currently unavailable/i.test(e?.message || '')) {
        setStockAlertMessage(e.message);
      } else {
        toast({ title: "Error", description: e.message, variant: "destructive" });
      }
    }
  };

  const onRemoveItem = async (orderId: string, cartItemId: string) => {
    const order = activeDineInOrders.find(o => o.orderId === orderId);
    if (!order) return;
    const newItems = order.items.filter(item => item.cartItemId !== cartItemId);
    try {
      if (newItems.length > 0) {
        await updateOrderItems(orderId, newItems);
      } else {
        await updateOrderStatus(orderId, 'Cancelled', 'Vendor cleared all items from the table.');
      }
    } catch (e: any) {
      if (/not enough stock|out of stock|no longer available|currently unavailable/i.test(e?.message || '')) {
        setStockAlertMessage(e.message);
      } else {
        toast({ title: "Error", description: e.message, variant: "destructive" });
      }
    }
  };

  const handleAddItemsToTable = async (
    itemsToAdd: { menuItem: MenuItem; quantity: number; customizationDetails?: Record<string, string | string[]>; price?: number }[],
    notes?: string
  ) => {
    if (!vendor || addItemDialogState.tableNumber === null) return;
    const tableIdentifier = String(addItemDialogState.tableNumber);
    const isTakeAway = tableIdentifier.startsWith('Take Away');
    const customerName = isTakeAway ? tableIdentifier : `Table ${tableIdentifier}`;
    const existingOrder = activeDineInOrders.find(o => isTakeAway ? (o.customer?.name === customerName || o.tableId === tableIdentifier) : (o.tableId === tableIdentifier || o.customer?.name === customerName));

    const cartItems = itemsToAdd.map(({ menuItem, quantity, customizationDetails, price }) => {
      const details = customizationDetails || {};
      const cartItemId = generateCartItemId(menuItem.id, details);
      return {
        ...menuItem,
        quantity,
        price: price ?? ((menuItem.dineInPrice && menuItem.dineInPrice > 0) ? menuItem.dineInPrice : (menuItem.isDiscountActive && menuItem.discountPrice ? menuItem.discountPrice : menuItem.price)),
        customizationDetails: details,
        cartItemId
      };
    });

    if (existingOrder) {
      try {
        const nextRound = (existingOrder.orderRound || 1) + 1;
        await addRoundToOrder(existingOrder.orderId, cartItems as any, notes);
        toast({ title: `⚡ Round ${nextRound} Added!`, description: `Added items to ${customerName}.` });
      } catch (e: any) {
        if (/not enough stock|out of stock|no longer available|currently unavailable/i.test(e?.message || '')) {
          setStockAlertMessage(e.message);
        } else {
          toast({ title: "Error", description: e.message, variant: "destructive" });
        }
      }
    } else {
      try {
        await addOrder({
          cartItems: cartItems,
          customer: { username: vendor.username, name: customerName }, // use vendor username as customer for internal orders
          allVendors: [vendor],
          paymentMethod: 'Pay at Counter',
          deliveryOptions: { [vendor.username]: isTakeAway ? 'Self Pickup' : 'Dine-In' },
          tableId: isTakeAway ? undefined : String(tableIdentifier),
          customNotes: notes?.trim() ? { [vendor.username]: notes.trim() } : undefined,
        });
        toast({ title: "Order Started", description: `${customerName} is now occupied.` });
      } catch (e: any) {
        if (/not enough stock|out of stock|no longer available|currently unavailable/i.test(e?.message || '')) {
          setStockAlertMessage(e.message);
        } else {
          toast({ title: "Error", description: e.message, variant: "destructive" });
        }
      }
    }
  };

  const handleCompleteOrder = async (orderId: string, takeAwayIdentifier?: string) => {
    try {
      const mergedIds = (billOrder as any)?._mergedOrderIds as string[] | undefined;
      if (mergedIds && mergedIds.length > 0) {
        await Promise.all(mergedIds.map(id => updateOrderStatus(id, 'Delivered')));
      } else {
        await updateOrderStatus(orderId, 'Delivered');
      }

      // Immediately clear any alert state for this table so vacant table is instantly clean
      if (billOrder) {
        const tableId = billOrder.tableId ? String(billOrder.tableId) : '';
        const match = billOrder.customer?.name?.match(/Table\s+(\d+)/i);
        const derivedNum = match ? match[1] : '';
        const custName = billOrder.customer?.name || '';
        setRecentlyAlertedTables(prev => {
          const updated = { ...prev };
          if (tableId) delete updated[tableId];
          if (derivedNum) delete updated[derivedNum];
          if (custName) delete updated[custName];
          if (takeAwayIdentifier) delete updated[takeAwayIdentifier];
          return updated;
        });
      }

      setBillOrder(null);
      toast({ title: "Order Completed", description: "The order has been marked as complete." });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  const handleCustomerStatusChange = (order: Order, newStatus: OrderStatus, reason?: string) => {
    if (newStatus === 'Cancelled') {
      setCustomerOrderToCancel(order);
    } else {
      updateOrderStatus(order.orderId, newStatus, reason);
    }
  };

  const handleCustomerCancellationConfirm = (reason: string) => {
    if (customerOrderToCancel) {
      updateOrderStatus(customerOrderToCancel.orderId, 'Cancelled', reason);
      setCustomerOrderToCancel(null);
    }
  };

  if (isLoading || isVendorLoading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin" />
      </div>
    )
  }

  if (!isPageVendorOwner) {
    return (
      <div className="flex h-screen items-center justify-center p-4">
        <p>You are not authorized to view this page.</p>
      </div>
    );
  }

  if (!vendor) {
    return (
      <div className="flex-1 flex items-center justify-center p-4">
        <p>Vendor not found.</p>
      </div>
    )
  }

  if (!vendor.canAcceptDineIn) {
    return (
      <div className="flex-1 flex items-center justify-center p-4">
        <Card className="w-full max-w-lg text-center p-6 bg-muted/50 rounded-2xl">
          <CardHeader>
            <div className="mx-auto bg-destructive/10 text-destructive rounded-full h-16 w-16 flex items-center justify-center">
              <Ban className="h-8 w-8" />
            </div>
            <CardTitle className="text-destructive mt-4">
              Dine-In Not Available
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p>
              The Dine-In ordering feature for this vendor has been disabled by the administrator.
            </p>
          </CardContent>
          <CardFooter>
            <Button asChild className="w-full">
              <Link href="/admin/dashboard">
                Back to Dashboard
              </Link>
            </Button>
          </CardFooter>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-screen bg-background text-foreground">
      <Header pageVendor={vendor} />
      <main className="flex-1 container mx-auto px-4 py-6 max-w-7xl">
        {/* Floor Control & Summary Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6 bg-card p-4 rounded-2xl border border-border/70 shadow-2xs">
          <div>
            <h1 className="text-lg sm:text-xl font-bold font-headline text-foreground flex items-center gap-2">
              <Utensils className="h-5 w-5 text-primary" />
              <span>Dine-In Tables</span>
            </h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              {vendor?.shopName}
            </p>
          </div>

          {/* Real-time Status Badges */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="h-8 inline-flex items-center gap-1.5 px-3 rounded-full text-xs font-semibold bg-muted text-foreground border border-border/60">
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
              <span>{availableCount} Available</span>
            </div>

            <div className="h-8 inline-flex items-center gap-1.5 px-3 rounded-full text-xs font-semibold bg-muted text-foreground border border-border/60">
              <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />
              <span>{occupiedCount} Occupied {activeDiningTotal > 0 && `(₹${activeDiningTotal.toFixed(0)})`}</span>
            </div>

            {/* Today's Sales */}
            <div className="h-8 inline-flex items-center gap-1.5 px-3 rounded-full text-xs font-semibold bg-muted text-foreground border border-border/60">
              <IndianRupee className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <span>Today: {typeof todaysSales === 'number' ? `₹${todaysSales.toFixed(0)}` : '₹--'}</span>
              <button
                type="button"
                onClick={handleFetchTodaysSales}
                disabled={isFetchingSales}
                className="hover:text-primary transition-colors cursor-pointer ml-0.5"
                title="Refresh Today's Sales"
              >
                {isFetchingSales ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
              </button>
            </div>

            {/* Active Customer Online Orders Trigger */}
            <Collapsible open={isDrawerOpen} onOpenChange={setIsDrawerOpen}>
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className={cn(
                    "h-8 inline-flex items-center gap-1.5 px-3 rounded-full text-xs transition-all shadow-xs cursor-pointer border",
                    activeCustomerOrders.length > 0
                      ? "bg-red-600 hover:bg-red-700 text-white animate-bounce border-red-700 font-extrabold"
                      : "bg-muted hover:bg-muted/80 text-foreground font-semibold border-border/60"
                  )}
                >
                  <Package className={cn("h-3.5 w-3.5", activeCustomerOrders.length > 0 ? "text-white" : "text-primary")} />
                  <span>Online Orders ({activeCustomerOrders.length})</span>
                  <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", isDrawerOpen && "rotate-180")} />
                </button>
              </CollapsibleTrigger>
            </Collapsible>
          </div>
        </div>

        {/* Collapsible Online Customer Orders */}
        {isDrawerOpen && (
          <div className="mb-6 p-4 rounded-3xl border border-orange-500/30 bg-orange-500/5 shadow-xs">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-orange-600 dark:text-orange-400 mb-3 flex items-center gap-1.5">
              <Package className="h-3.5 w-3.5" />
              <span>Incoming Online Customer Orders</span>
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              {activeCustomerOrders.length > 0 ? (
                activeCustomerOrders.map((order, index) => (
                  <CustomerOrderCard
                    key={order.orderId || index}
                    order={order}
                    vendor={vendor}
                    onStatusChange={handleCustomerStatusChange}
                    onShowQrCode={setQrCodeOrder}
                  />
                ))
              ) : (
                <p className="text-center text-xs text-muted-foreground col-span-full py-4">No active online customer orders.</p>
              )}
            </div>
          </div>
        )}

        {/* Tables Floor Plan Grid */}
        {tableCount > 0 || takeAwayTables.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-5">
            {Array.from({ length: tableCount }, (_, i) => i + 1).map((tableNum) => (
              <TableCard
                key={tableNum}
                tableNumber={tableNum}
                order={tableOrders[String(tableNum)] || null}
                isAlerted={Boolean(recentlyAlertedTables[String(tableNum)])}
                alertInfo={recentlyAlertedTables[String(tableNum)]}
                onDismissAlert={() => handleDismissAlert(String(tableNum))}
                onAddItem={handleOpenAddItemDialog}
                onViewBill={setBillOrder}
                onShowQrCode={setQrCodeOrder}
                onTransferTable={handleOpenTransferDialog}
                onItemQuantityChange={handleItemQuantityChange}
                onRemoveItem={onRemoveItem}
                onToggleItemServed={handleToggleItemServed}
                onAcceptOrder={handleAcceptOrder}
                onMarkAllServed={handleMarkAllServed}
              />
            ))}
            {takeAwayTables.map(id => (
              <TableCard
                key={id}
                tableNumber={id}
                order={tableOrders[id] || null}
                isAlerted={Boolean(recentlyAlertedTables[id])}
                alertInfo={recentlyAlertedTables[id]}
                onDismissAlert={() => handleDismissAlert(id)}
                onAddItem={handleOpenAddItemDialog}
                onViewBill={setBillOrder}
                onShowQrCode={setQrCodeOrder}
                onTransferTable={handleOpenTransferDialog}
                onItemQuantityChange={handleItemQuantityChange}
                onRemoveItem={onRemoveItem}
                onToggleItemServed={handleToggleItemServed}
                onAcceptOrder={handleAcceptOrder}
                onMarkAllServed={handleMarkAllServed}
              />
            ))}
          </div>
        ) : (
          <div className="text-center py-20 bg-card rounded-3xl border border-dashed border-border/80">
            <p className="text-sm text-muted-foreground">You have not configured any dine-in tables.</p>
            <Button variant="link" asChild className="mt-2 font-bold"><Link href="/admin/details">Go to settings to add tables</Link></Button>
          </div>
        )}
      </main>
      <BillViewDialog
        order={billOrder}
        vendor={vendor}
        open={!!billOrder}
        onOpenChange={() => setBillOrder(null)}
        onComplete={handleCompleteOrder}
        onShowQrCode={setQrCodeOrder}
      />
      <QrCodeDialog
        order={qrCodeOrder}
        vendor={vendor}
        open={!!qrCodeOrder}
        onOpenChange={() => setQrCodeOrder(null)}
      />
      <AddItemDialog
        open={addItemDialogState.open}
        onOpenChange={(open) => setAddItemDialogState({ ...addItemDialogState, open })}
        onAddItems={handleAddItemsToTable}
        menuItems={vendorMenuItems}
        categories={vendorCategories}
        vendor={vendor}
      />
      <TransferTableDialog
        open={transferDialogState.open}
        onOpenChange={(open) =>
          !isTransferringTable &&
          setTransferDialogState((prev) => ({ ...prev, open }))
        }
        sourceTable={transferDialogState.sourceTable}
        order={transferDialogState.order}
        tableCount={tableCount}
        tableOrders={tableOrders}
        onConfirmTransfer={handleConfirmTransferTable}
        isTransferring={isTransferringTable}
      />
      <CancellationReasonDialog
        isOpen={!!customerOrderToCancel}
        onOpenChange={() => setCustomerOrderToCancel(null)}
        onConfirm={handleCustomerCancellationConfirm}
      />
      <Dialog open={!!stockAlertMessage} onOpenChange={(open) => !open && setStockAlertMessage(null)}>
        <DialogContent className="max-w-sm rounded-3xl p-6 text-center">
          <DialogHeader className="items-center space-y-2">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <DialogTitle className="text-lg font-bold">Out of Stock</DialogTitle>
            <DialogDescription className="text-sm text-foreground/80">
              {stockAlertMessage}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-2 sm:justify-center">
            <Button
              onClick={() => setStockAlertMessage(null)}
              className="w-full sm:w-32 rounded-xl font-bold"
            >
              Got it
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
