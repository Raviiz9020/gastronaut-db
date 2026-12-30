'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { 
  Home, 
  Utensils, 
  Package, 
  Store, 
  Menu as MenuIcon, 
  Heart, 
  Info, 
  FileText, 
  ShieldCheck, 
  RotateCcw, 
  User, 
  LogOut, 
  LogIn,
  ChevronRight,
  Sparkles,
  Award,
  Zap,
  HelpCircle
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useCustomer } from '@/context/customer-context';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetTrigger,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Separator } from '@/components/ui/separator';

export default function MobileBottomNav() {
  const pathname = usePathname();
  const router = useRouter();
  const { customer, logout } = useCustomer();
  const [isMoreOpen, setIsMoreOpen] = useState(false);

  // Hide on admin, super-admin, rider, auth routes, and vendor in-store QR pages
  const isExcludedRoute = 
    pathname.startsWith('/admin') || 
    pathname.startsWith('/super-admin') || 
    pathname.startsWith('/rider') ||
    pathname.startsWith('/vendor/') ||
    pathname === '/customer-login' ||
    pathname === '/customer-signup' ||
    pathname === '/forgot-password' ||
    pathname === '/reset-password';

  if (isExcludedRoute) {
    return null;
  }

  const navItems = [
    { href: '/', label: 'Home', icon: Home, exact: true },
    { href: '/menu', label: 'Menu', icon: Utensils },
    { href: '/track', label: 'Orders', icon: Package },
    { href: '/vendor-details', label: 'Kitchens', icon: Store },
  ];

  const handleNavigate = (href: string) => {
    setIsMoreOpen(false);
    router.push(href);
  };

  const handleAuthAction = () => {
    setIsMoreOpen(false);
    if (customer) {
      logout();
      router.push('/');
    } else {
      const redirectUrl = encodeURIComponent(window.location.pathname + window.location.search);
      router.push(`/customer-login?redirectUrl=${redirectUrl}`);
    }
  };

  return (
    <div className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-background/95 backdrop-blur-md border-t border-primary/15 shadow-[0_-4px_20px_rgba(0,0,0,0.06)] dark:shadow-[0_-4px_20px_rgba(0,0,0,0.4)] pb-[env(safe-area-inset-bottom)]">
      <nav className="flex items-center justify-around h-16 px-2 max-w-lg mx-auto">
        {navItems.map((item) => {
          const isActive = item.exact 
            ? pathname === item.href 
            : pathname.startsWith(item.href);
          const Icon = item.icon;

          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex flex-col items-center justify-center flex-1 py-1 transition-all duration-200",
                isActive 
                  ? "text-primary font-bold scale-105" 
                  : "text-muted-foreground hover:text-foreground font-medium"
              )}
            >
              <div className={cn(
                "p-1 rounded-full transition-colors",
                isActive && "bg-primary/10"
              )}>
                <Icon className={cn("h-5 w-5", isActive ? "text-primary" : "text-muted-foreground")} />
              </div>
              <span className="text-[11px] tracking-tight mt-0.5">{item.label}</span>
            </Link>
          );
        })}

        {/* More Options Tab (Drawer) */}
        <Sheet open={isMoreOpen} onOpenChange={setIsMoreOpen}>
          <SheetTrigger asChild>
            <button
              type="button"
              className={cn(
                "flex flex-col items-center justify-center flex-1 py-1 transition-all duration-200",
                isMoreOpen || pathname === '/about' || pathname === '/benefits' || pathname === '/cancellation-refund-policy' || pathname === '/support'
                  ? "text-primary font-bold scale-105" 
                  : "text-muted-foreground hover:text-foreground font-medium"
              )}
            >
              <div className={cn(
                "p-1 rounded-full transition-colors relative",
                (isMoreOpen || pathname === '/about' || pathname === '/benefits' || pathname === '/support') && "bg-primary/10"
              )}>
                <MenuIcon className="h-5 w-5" />
                <span className="absolute -top-0.5 -right-0.5 flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-pink-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-pink-500"></span>
                </span>
              </div>
              <span className="text-[11px] tracking-tight mt-0.5">More</span>
            </button>
          </SheetTrigger>
          <SheetContent side="bottom" className="rounded-t-3xl max-h-[85vh] overflow-y-auto px-5 pb-8 pt-6">
            <SheetHeader className="text-left pb-3">
              <SheetTitle className="text-lg font-headline font-bold text-primary flex items-center gap-2">
                Quick Navigation & Info
              </SheetTitle>
              <SheetDescription className="text-xs text-muted-foreground">
                Explore community kitchens, discover benefits, and access legal policies.
              </SheetDescription>
            </SheetHeader>

            {/* Featured Why Us / Benefits Card */}
            <div
              onClick={() => handleNavigate('/benefits')}
              role="button"
              tabIndex={0}
              className="mt-1 mb-4 p-3.5 rounded-2xl bg-gradient-to-br from-pink-500/15 via-purple-500/10 to-amber-500/15 border border-pink-500/30 hover:border-pink-500/50 shadow-xs cursor-pointer transition-all active:scale-[0.98] group text-left"
            >
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div className="p-2 rounded-xl bg-gradient-to-tr from-pink-500 to-rose-400 text-white shadow-md shadow-pink-500/20 shrink-0">
                    <Heart className="h-4 w-4 fill-white" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h4 className="text-[13px] sm:text-sm font-bold text-foreground group-hover:text-primary transition-colors whitespace-nowrap">
                        Why HyperDelivery?
                      </h4>
                      <span className="text-[9px] uppercase font-bold tracking-wide px-1.5 py-0.5 rounded-full bg-pink-500 text-white shadow-xs shrink-0 whitespace-nowrap">
                        Why Us?
                      </span>
                    </div>
                    <p className="text-[11px] sm:text-xs text-muted-foreground mt-0.5 truncate">
                      Foodies & Home Chefs benefits
                    </p>
                  </div>
                </div>
                <div className="p-1 rounded-full bg-background/80 text-muted-foreground group-hover:text-primary transition-colors shrink-0">
                  <ChevronRight className="h-4 w-4" />
                </div>
              </div>

              {/* Feature highlights pill row */}
              <div className="mt-3 pt-2.5 border-t border-border/40 flex flex-wrap gap-1.5">
                <span className="inline-flex items-center gap-1 text-[11px] font-medium bg-background/90 border border-border/50 px-2.5 py-0.5 rounded-full text-foreground shadow-2xs">
                  <Sparkles className="h-3 w-3 text-amber-500" /> Flat ₹5 Fee
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium bg-background/90 border border-border/50 px-2.5 py-0.5 rounded-full text-foreground shadow-2xs">
                  <Award className="h-3 w-3 text-purple-500" /> HyperPoints
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium bg-background/90 border border-border/50 px-2.5 py-0.5 rounded-full text-foreground shadow-2xs">
                  <Zap className="h-3 w-3 text-emerald-500" /> Early Delivery
                </span>
              </div>
            </div>

            {customer ? (
              <div className="flex items-center gap-3 p-3 bg-muted/40 rounded-2xl mb-4 border border-border/50">
                <Avatar className="h-10 w-10 border border-primary/20">
                  {customer.imageUrl && <AvatarImage src={customer.imageUrl} alt={customer.name} />}
                  <AvatarFallback className="bg-primary/10 text-primary font-bold">
                    {customer.name?.charAt(0)?.toUpperCase() || 'U'}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-sm truncate">{customer.name}</p>
                  <p className="text-xs text-muted-foreground truncate">{customer.contact || customer.email || 'Customer'}</p>
                </div>
                <Button 
                  variant="outline" 
                  size="sm" 
                  onClick={() => handleNavigate('/customer-details')}
                  className="rounded-xl text-xs"
                >
                  Details
                </Button>
              </div>
            ) : null}

            <div className="space-y-1">
              <div className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider px-3 py-1">
                Explore HyperDelivery
              </div>

              <button
                onClick={() => handleNavigate('/about')}
                className="w-full flex items-center justify-between p-3 rounded-xl hover:bg-muted/60 text-left transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-blue-500/10 text-blue-500">
                    <Info className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">About Us</p>
                    <p className="text-xs text-muted-foreground">Our story & community mission</p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </button>

              <button
                onClick={() => handleNavigate('/partner')}
                className="w-full flex items-center justify-between p-3 rounded-xl hover:bg-muted/60 text-left transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-500">
                    <Store className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">Partner with Us</p>
                    <p className="text-xs text-muted-foreground">List your restaurant, kitchen or shop</p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </button>
            </div>

            <Separator className="my-3" />

            <div className="space-y-1">
              <div className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider px-3 py-1">
                Policies & Support
              </div>

              <button
                onClick={() => handleNavigate('/support')}
                className="w-full flex items-center justify-between p-3 rounded-xl hover:bg-muted/60 text-left transition-colors bg-primary/5 border border-primary/15"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-primary/15 text-primary">
                    <HelpCircle className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <p className="text-sm font-semibold text-foreground">Help & Support</p>
                    </div>
                    <p className="text-xs text-muted-foreground">Order issues, live tracking & WhatsApp</p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </button>

              <button
                onClick={() => handleNavigate('/cancellation-refund-policy')}
                className="w-full flex items-center justify-between p-3 rounded-xl hover:bg-muted/60 text-left transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-amber-500/10 text-amber-500">
                    <RotateCcw className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">Cancellation & Refunds</p>
                    <p className="text-xs text-muted-foreground">Returns, cancellation terms & refunds</p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </button>

              <button
                onClick={() => handleNavigate('/terms-of-service')}
                className="w-full flex items-center justify-between p-3 rounded-xl hover:bg-muted/60 text-left transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-indigo-500/10 text-indigo-500">
                    <FileText className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">Terms of Service</p>
                    <p className="text-xs text-muted-foreground">Platform usage terms & conditions</p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </button>

              <button
                onClick={() => handleNavigate('/privacy-policy')}
                className="w-full flex items-center justify-between p-3 rounded-xl hover:bg-muted/60 text-left transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-500">
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">Privacy Policy</p>
                    <p className="text-xs text-muted-foreground">How we safeguard your data</p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </button>
            </div>

            <Separator className="my-4" />

            <Button
              variant={customer ? "destructive" : "default"}
              onClick={handleAuthAction}
              className="w-full rounded-2xl h-11 font-semibold flex items-center justify-center gap-2"
            >
              {customer ? (
                <>
                  <LogOut className="h-4 w-4" />
                  Logout
                </>
              ) : (
                <>
                  <LogIn className="h-4 w-4" />
                  Login / Signup
                </>
              )}
            </Button>
          </SheetContent>
        </Sheet>
      </nav>
    </div>
  );
}
