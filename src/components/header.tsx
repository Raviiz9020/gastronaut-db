'use client';

import Link from 'next/link';
import { Package, Utensils, User, LogOut, LogIn, Shield, Crown, Wand2, Info, Settings, Users, Sparkles, ShoppingCart, Heart, Award, Building, Table, RefreshCw } from 'lucide-react';
import { Button } from './ui/button';
import { useCart } from '@/context/cart-context';
import { Badge } from './ui/badge';
import CartSheet from './cart-sheet';
import { useState, useEffect, useMemo, useTransition } from 'react';
import { useCustomer } from '@/context/customer-context';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { Avatar, AvatarFallback, AvatarImage } from './ui/avatar';
import { useRouter, usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import Logo from './logo';
import type { Vendor } from '@/types';
import { useVendor } from '@/context/vendor-context';
import { addDays, format, parseISO } from 'date-fns';
import { Separator } from './ui/separator';
import { LocationPicker } from './location-picker';

const navLinks = [
  { href: '/menu', label: 'Menu', icon: Utensils },
  { href: '/track', label: 'Track Order', icon: Package },
  { href: '/vendor-details', label: 'Our Vendors', icon: Users },
  { href: '/benefits', label: 'Why Us?', icon: Heart },
];

interface HeaderProps {
    pageVendor?: Vendor | null;
    tableId?: string | null;
    onOpenOrderAtHome?: () => void;
}

export default function Header({ pageVendor, tableId, onOpenOrderAtHome }: HeaderProps) {
  const { totalItems, totalPrice } = useCart();
  const [isCartOpen, setIsCartOpen] = useState(false);
  const isTableMode = Boolean(tableId);
  const { customer, logout, fetchCustomer, isAuthLoading: isCustomerLoading } = useCustomer();
  const { vendor: loggedInVendor, vendors } = useVendor();
  const router = useRouter();
  const pathname = usePathname();
  const [isRefreshing, setIsRefreshing] = useState(false);

  useEffect(() => {
    if (!isCustomerLoading && customer) {
      const isProfileIncomplete = !customer.email || !customer.termsAccepted || !customer.address || !customer.contact || !customer.latitude || !customer.longitude;
      const isOnDetailsPage = pathname === '/customer-details';
      
      if (isProfileIncomplete && !isOnDetailsPage) {
        router.push('/customer-details');
      }
    }
  }, [customer, pathname, router, isCustomerLoading]);

  const handleLogout = () => {
    logout();
    router.push('/');
  };

  const handleLoginClick = () => {
    const redirectUrl = encodeURIComponent(window.location.pathname + window.location.search);
    router.push(`/customer-login?redirectUrl=${redirectUrl}`);
  };
  
  const handleVendorLoginClick = () => {
    const redirectUrl = encodeURIComponent(window.location.pathname + window.location.search);
    router.push(`/admin/login?redirectUrl=${redirectUrl}`);
  }

  const isAdminRoute = pathname.startsWith('/admin') || pathname.startsWith('/super-admin');
  
  const authRoutes = [
    '/customer-login', 
    '/customer-signup', 
    '/customer-details', 
    '/forgot-password', 
    '/reset-password', 
  ];

  if (isAdminRoute || authRoutes.includes(pathname)) {
    return null;
  }
  
  const isVendorOwner = pageVendor && loggedInVendor && pageVendor.username === loggedInVendor.username;
  const showVendorLogin = pageVendor && !isVendorOwner;
  
  const { availablePoints, pointsExpiryDate, vendorPointsBreakdown } = useMemo(() => {
    if (!customer) return { availablePoints: 0, pointsExpiryDate: null, vendorPointsBreakdown: [] };
    
    const totalPoints = Object.values(customer.hyperPoints || {}).reduce((sum, points) => sum + points, 0);
    const totalLockedPoints = Object.values(customer.lockedPoints || {}).reduce((sum, points) => sum + points, 0);
    const availablePoints = totalPoints - totalLockedPoints;

    let expiry: string | null = null;
    if (customer.lastActivityDate && availablePoints > 0) {
        const expiryDate = addDays(parseISO(customer.lastActivityDate), 60);
        expiry = format(expiryDate, 'dd MMM yyyy');
    }

    const breakdown = Object.entries(customer.hyperPoints || {})
      .map(([vendorId, points]) => {
        const vendor = vendors.find(v => v.username === vendorId);
        const locked = customer.lockedPoints?.[vendorId] || 0;
        return {
          vendorName: vendor?.shopName || 'Unknown Vendor',
          available: points - locked,
        };
      })
      .filter(item => item.available > 0)
      .sort((a,b) => b.available - a.available);
    
    return { availablePoints, pointsExpiryDate: expiry, vendorPointsBreakdown: breakdown };
  }, [customer, vendors]);
  
  const handleRefreshPoints = async () => {
    if (!customer) return;
    setIsRefreshing(true);
    await fetchCustomer(customer.username);
    setIsRefreshing(false);
  }

  const vendorTableUrl = useMemo(() => {
    if (isVendorOwner && pageVendor) {
      const identifier = pageVendor.slug || pageVendor.username;
      return `/vendor/${identifier}/tables`;
    }
    return null;
  }, [isVendorOwner, pageVendor]);


  const isVendorPage = Boolean(pageVendor) || pathname.startsWith('/vendor/');
  const shouldHideCustomerNav = isTableMode || isVendorPage;

  const visibleNavLinks = useMemo(() => {
    if (isVendorPage) {
      return [];
    }
    return navLinks;
  }, [isVendorPage]);

  return (
    <header className="sticky top-0 z-50 w-full border-b border-primary/10 bg-background/95 backdrop-blur-sm">
      {customer?.isDemoCustomer && (
        <div className="bg-primary/10 text-primary py-1.5 px-4 text-center text-[10px] sm:text-xs font-bold border-b border-primary/20 animate-pulse">
          DEMO MODE: You are viewing sample shops only. Orders placed will not be fulfilled.
        </div>
      )}
      <div className="max-w-7xl mx-auto flex h-16 items-center justify-between px-3 sm:px-6 lg:px-8 gap-2">
        <div className="flex items-center gap-2 sm:gap-6 min-w-0">
            <Link href="/" className="flex items-center gap-2.5 group shrink-0">
              <div className="h-9 w-9 sm:h-10 sm:w-10 rounded-full transition-transform duration-200 group-hover:scale-105">
                <Logo className="h-full w-full text-primary" />
              </div>
              <span className="font-headline text-xl sm:text-2xl font-black tracking-tight text-foreground hidden sm:inline-block">
                Hyper<span className="text-primary">Delivery</span>
              </span>
            </Link>
            {isTableMode ? (
              <Badge variant="outline" className="bg-primary/10 text-primary border-primary/30 font-bold text-xs gap-1.5 px-3 py-1.5 rounded-full flex items-center shadow-2xs">
                <Utensils className="h-3.5 w-3.5" />
                <span>Table {tableId}</span>
              </Badge>
            ) : !isAdminRoute && !pathname.startsWith('/rider') && !isVendorPage ? (
              <LocationPicker variant="full" className="flex max-w-[148px] sm:max-w-[175px] md:max-w-none min-w-0" />
            ) : null}
            {visibleNavLinks.length > 0 && (
              <nav className="hidden lg:flex items-center gap-6 text-sm">
                {visibleNavLinks.map(link => (
                     <Link 
                        key={link.href} 
                        href={link.href} 
                        className={cn(
                            "transition-colors duration-200",
                            pathname === link.href 
                                ? "text-primary font-bold" 
                                : "text-muted-foreground font-medium hover:text-foreground"
                        )}
                     >
                           {link.label}
                     </Link>
                ))}
              </nav>
            )}
        </div>
        
        <div className="flex items-center gap-4">
            {isTableMode && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  if (onOpenOrderAtHome) {
                    onOpenOrderAtHome();
                  } else if (typeof window !== 'undefined') {
                    window.dispatchEvent(new Event('open-dinein-discovery'));
                  }
                }}
                className="h-8 px-2.5 sm:px-3 rounded-full border-primary/30 bg-primary/10 hover:bg-primary/20 text-primary font-bold text-xs flex items-center gap-1.5 shadow-2xs transition-all active:scale-95 cursor-pointer"
              >
                <span className="text-xs">🏠</span>
                <span>Order at Home</span>
                <Sparkles className="w-3 h-3 text-primary shrink-0 animate-pulse" />
              </Button>
            )}
            {isVendorOwner && loggedInVendor && !isTableMode ? (
                <div className="flex items-center gap-2">
                  {vendorTableUrl && (
                    <Link href={vendorTableUrl} passHref>
                      <Button variant="outline" size="icon">
                        <Table />
                      </Button>
                    </Link>
                  )}
                 <Link href="/admin/dashboard/orders/live" passHref>
                    <Button className="font-semibold shadow-xs">
                        Live Orders
                    </Button>
                </Link>
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                    <Button variant="ghost" className="flex items-center gap-2">
                        <Avatar className="h-8 w-8">
                            {loggedInVendor.imageUrl && <AvatarImage src={loggedInVendor.imageUrl} alt={loggedInVendor.name} />}
                            <AvatarFallback>{loggedInVendor.name.charAt(0).toUpperCase()}</AvatarFallback>
                        </Avatar>
                        <span className="hidden sm:inline-block">{loggedInVendor.name}</span>
                    </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                    <DropdownMenuLabel>Vendor Account</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => router.push('/admin/dashboard')}>
                        <Settings className="mr-2 h-4 w-4"/>
                        Dashboard
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={logout}>
                        <LogOut className="mr-2 h-4 w-4"/>
                        Logout
                    </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
                </div>
            ) : (showVendorLogin && !shouldHideCustomerNav) ? (
                <Button variant="outline" onClick={handleVendorLoginClick}>
                    <LogIn className="mr-2 h-4 w-4"/>
                    Vendor
                </Button>
            ) : null}

            {!isVendorOwner && !shouldHideCustomerNav && (
              <div className="hidden sm:block relative">
                 <Button
                    variant="outline"
                    className="border-primary/20 text-foreground hover:bg-primary/5 hover:text-primary flex items-center gap-2 px-4 font-semibold transition-colors shadow-xs"
                    onClick={() => setIsCartOpen(true)}
                >
                    <ShoppingCart className="h-4 w-4 text-primary" />
                    <span>
                      {totalPrice > 0 ? `₹${totalPrice.toFixed(2)}` : 'Cart'}
                    </span>
                </Button>
                {totalItems > 0 && (
                  <Badge
                    variant="destructive"
                    className="absolute top-0 right-0 translate-x-1/2 -translate-y-1/2 flex h-6 w-6 items-center justify-center rounded-full p-0"
                  >
                    {totalItems}
                  </Badge>
                )}
              </div>
            )}

            {customer && !isVendorOwner && !shouldHideCustomerNav ? (
                 <div className="flex items-center gap-2">
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                        <Button variant="ghost" className="flex items-center gap-2">
                            <Avatar className="h-8 w-8">
                                {customer.imageUrl && <AvatarImage src={customer.imageUrl} alt={customer.name} />}
                                <AvatarFallback>{customer.name.charAt(0).toUpperCase()}</AvatarFallback>
                            </Avatar>
                            <span className="hidden sm:inline-block">{customer.name}</span>
                        </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-64">
                          <DropdownMenuLabel>My Account</DropdownMenuLabel>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem className="flex-col items-start gap-1 focus:bg-transparent">
                              <div className="flex items-center">
                                  <Award className="mr-2 h-4 w-4 text-primary" />
                                  <span className="font-semibold">Points: {availablePoints}</span>
                              </div>
                              {pointsExpiryDate && availablePoints > 0 && (
                                  <p className="text-xs text-destructive ml-6">
                                      Expires on: {pointsExpiryDate}
                                  </p>
                              )}
                          </DropdownMenuItem>
                          
                          <DropdownMenuSeparator />
                           <DropdownMenuLabel className="text-xs text-muted-foreground px-2 flex justify-between items-center">
                                <span>Points by Vendor</span>
                                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={handleRefreshPoints}>
                                     <RefreshCw className={cn("h-3 w-3", isRefreshing && "animate-spin")} />
                                </Button>
                           </DropdownMenuLabel>
                          {vendorPointsBreakdown.length > 0 ? (
                              <div className="max-h-40 overflow-y-auto px-2">
                                {vendorPointsBreakdown.map(item => (
                                  <div key={item.vendorName} className="flex justify-between items-center text-xs py-1">
                                    <div className="flex items-center gap-2 truncate">
                                        <Building className="h-3 w-3 text-muted-foreground"/>
                                        <span className="truncate">{item.vendorName}</span>
                                    </div>
                                    <span className="font-mono font-semibold text-green-600 dark:text-green-400">{item.available} HP</span>
                                  </div>
                                ))}
                              </div>
                          ) : (
                            <p className="px-2 text-xs text-muted-foreground">No points earned yet.</p>
                          )}
                          
                          <DropdownMenuSeparator />
                           <DropdownMenuItem onClick={() => router.push('/track')}>
                              <Package className="mr-2 h-4 w-4"/>
                              My Orders
                          </DropdownMenuItem>
                           <DropdownMenuItem onClick={() => router.push('/customer-details')}>
                              <Settings className="mr-2 h-4 w-4"/>
                              My Details
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={handleLogout}>
                              <LogOut className="mr-2 h-4 w-4"/>
                              Logout
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                 </div>
            ) : (
                !loggedInVendor && !isVendorOwner && !shouldHideCustomerNav && (
                  <div className="flex items-center gap-2 shrink-0">
                      <Button variant="outline" onClick={handleLoginClick} className="h-9 px-2.5 sm:h-10 sm:px-4 text-xs sm:text-sm">
                          <User className="mr-1.5 sm:mr-2 h-4 w-4"/>
                          <span>Login</span>
                      </Button>
                  </div>
                )
            )}
        </div>
      </div>
       <CartSheet open={isCartOpen} onOpenChange={setIsCartOpen} />
    </header>
  );
}
