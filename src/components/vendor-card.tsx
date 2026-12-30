'use client';

import React, { useMemo } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { Star, Clock, MapPin, Tag, Utensils, Store } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import type { Vendor, Offer } from '@/types';
import { VendorStatus } from '@/types';
import { VendorStatusManager } from '@/lib/vendorStatusManager';
import { calculateDistanceInKm } from '@/lib/location-utils';
import { createSlug, cn } from '@/lib/utils';

interface VendorCardProps {
  vendor: Vendor;
  offers?: Offer[];
  userLocation?: { latitude: number; longitude: number } | null;
  className?: string;
  compactMobile?: boolean;
}

export default function VendorCard({
  vendor,
  offers = [],
  userLocation,
  className,
  compactMobile = false,
}: VendorCardProps) {
  // Vendor URL slug resolution
  const vendorUrl = useMemo(() => {
    const identifier = vendor.slug || (vendor.shopName ? createSlug(vendor.shopName) : vendor.username);
    return `/menu?vendor=${identifier}`;
  }, [vendor]);

  // Ratings calculation
  const { ratingAverage, ratingCount } = useMemo(() => {
    const count = vendor.ratingCount || 0;
    const sum = vendor.totalRatingSum || 0;
    const avg = count > 0 ? (sum / count).toFixed(1) : null;
    return { ratingAverage: avg, ratingCount: count };
  }, [vendor]);

  // Distance & Dynamic ETA calculation
  const { distanceKm, etaString } = useMemo(() => {
    if (!userLocation || vendor.latitude === undefined || vendor.longitude === undefined) {
      return { distanceKm: null, etaString: '20-25 min' };
    }

    const dist = calculateDistanceInKm(
      userLocation.latitude,
      userLocation.longitude,
      vendor.latitude,
      vendor.longitude
    );

    // Hyperlocal ETA formula: 15 mins base prep + 4 mins per km
    const transitTime = Math.ceil(dist * 4);
    const minEta = 15 + transitTime;
    const maxEta = minEta + 10;

    return {
      distanceKm: dist < 1 ? `${Math.round(dist * 1000)} m` : `${dist.toFixed(1)} km`,
      etaString: `${minEta}-${maxEta} min`,
    };
  }, [userLocation, vendor]);

  // Active vendor offer
  const activeOffer = useMemo(() => {
    return offers.find(o => !o.vendorUsername || o.vendorUsername === vendor.username);
  }, [offers, vendor]);

  // Render About / Tagline description
  const cateringText = 'We accept catering services for functions and birthdays';
  const renderDescription = () => {
    const text = vendor.about || vendor.tagline;
    if (!text) return null;

    const clampClass = compactMobile ? 'line-clamp-1 sm:line-clamp-2' : 'line-clamp-2';

    if (text.includes(cateringText)) {
      const parts = text.split(cateringText);
      return (
        <p className={cn('text-xs text-muted-foreground leading-snug sm:leading-relaxed', clampClass)}>
          {parts[0]} <span className="font-semibold text-blue-500">{cateringText}</span> {parts[1]}
        </p>
      );
    }
    return <p className={cn('text-xs text-muted-foreground leading-snug sm:leading-relaxed', clampClass)}>{text}</p>;
  };

  const shopStatus = useMemo(() => {
    return VendorStatusManager.getShopStatus(vendor);
  }, [vendor]);

  const isShopOpen = shopStatus.status === VendorStatus.OPEN;

  return (
    <Link href={vendorUrl} className="block group h-full">
      <Card
        className={cn(
          'relative flex overflow-hidden rounded-2xl border border-border/60 bg-card/90 backdrop-blur-sm transition-all duration-300 hover:shadow-xl hover:border-primary/40 hover:-translate-y-0.5 sm:hover:-translate-y-1',
          compactMobile ? 'flex-row h-[112px] sm:flex-col sm:h-full' : 'flex-col h-full',
          !isShopOpen && 'opacity-75 grayscale-[20%]',
          className
        )}
      >
        {/* Cover Photo / Hero Media */}
        <div
          className={cn(
            'relative overflow-hidden bg-muted shrink-0',
            compactMobile
              ? 'w-[104px] h-full sm:w-full sm:h-auto sm:aspect-[16/10]'
              : 'aspect-[16/10] w-full'
          )}
        >
          <Image
            src={vendor.shopImage || 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?w=800&auto=format&fit=crop&q=80'}
            alt={vendor.shopName || vendor.name || 'Vendor'}
            fill
            sizes={compactMobile ? '(max-width: 640px) 104px, (max-width: 1024px) 50vw, 33vw' : '(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw'}
            className="object-cover transition-transform duration-500 group-hover:scale-105"
            placeholder={vendor.shopImageBlur ? 'blur' : 'empty'}
            blurDataURL={vendor.shopImageBlur}
          />

          {/* Gradient Overlay for bottom badges */}
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />

          {/* Top Badges: Open/Closed & Category */}
          <div
            className={cn(
              'absolute top-2 left-2 right-2 flex items-center justify-between pointer-events-none',
              !compactMobile && 'top-2.5 left-2.5 right-2.5'
            )}
          >
            {isShopOpen ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-950/80 border border-emerald-500/40 text-[10px] font-semibold text-emerald-400 backdrop-blur-md">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Open
              </span>
            ) : compactMobile ? (
              <>
                <span className="inline-flex sm:hidden items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-900/85 border border-zinc-700/50 text-[10px] font-semibold text-zinc-200 backdrop-blur-md">
                  <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 shrink-0" />
                  Closed
                </span>
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-900/80 border border-zinc-700/40 text-[10px] font-semibold text-zinc-300 backdrop-blur-md max-w-full truncate">
                  <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 shrink-0" />
                  <span className="truncate">{shopStatus.msg || 'Closed'}</span>
                </span>
              </>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-900/80 border border-zinc-700/40 text-[10px] font-semibold text-zinc-300 backdrop-blur-md max-w-full truncate">
                <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 shrink-0" />
                <span className="truncate">{shopStatus.msg || 'Closed'}</span>
              </span>
            )}

            {vendor.category && (
              <span
                className={cn(
                  'items-center px-2 py-0.5 rounded-full bg-black/60 border border-white/20 text-[10px] font-medium text-white/90 backdrop-blur-md',
                  compactMobile ? 'hidden sm:inline-flex' : 'inline-flex'
                )}
              >
                {vendor.category}
              </span>
            )}
          </div>

          {/* Compact mobile full-width opening time strip (prevents "Opens at 1..." truncation) */}
          {compactMobile && !isShopOpen && shopStatus.msg && (
            <div className="sm:hidden absolute inset-x-0 bottom-0 bg-black/80 backdrop-blur-xs px-1 py-1 text-center pointer-events-none">
              <span className="text-[10px] font-semibold text-zinc-100 leading-none whitespace-nowrap">
                {shopStatus.msg}
              </span>
            </div>
          )}

          {/* Bottom Overlaid Badges: Offer & Distance/ETA */}
          <div
            className={cn(
              'absolute bottom-2 left-2 right-2 flex items-end justify-between gap-2 pointer-events-none',
              compactMobile && !isShopOpen && shopStatus.msg && 'hidden sm:flex',
              !compactMobile && 'bottom-2.5 left-2.5 right-2.5'
            )}
          >
            {/* Active Offer Ribbon */}
            {activeOffer ? (
              <span
                className={cn(
                  'inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-600/90 text-white text-[10px] sm:text-[11px] font-bold tracking-tight shadow-md backdrop-blur-sm truncate',
                  compactMobile ? 'max-w-full sm:max-w-[60%] sm:px-2.5 sm:py-1 sm:rounded-lg' : 'max-w-[60%] px-2.5 py-1 rounded-lg text-[11px]'
                )}
              >
                <Tag className="h-2.5 w-2.5 sm:h-3 sm:w-3 shrink-0" />
                <span className="truncate">{activeOffer.title}</span>
              </span>
            ) : (
              <div />
            )}

            {/* ETA & Distance Pill (hidden on photo in compact mobile, shown in right column instead) */}
            <span
              className={cn(
                'items-center gap-1 px-2.5 py-1 rounded-lg bg-black/75 border border-white/15 text-white text-[11px] font-medium backdrop-blur-md shrink-0 shadow-md',
                compactMobile ? 'hidden sm:inline-flex' : 'inline-flex'
              )}
            >
              <Clock className="h-3 w-3 text-amber-400" />
              <span>{etaString}</span>
              {distanceKm && (
                <>
                  <span className="text-white/40">•</span>
                  <span>{distanceKm}</span>
                </>
              )}
            </span>
          </div>
        </div>

        {/* Card Content & Details */}
        <CardContent
          className={cn(
            'flex flex-col flex-1 min-w-0',
            compactMobile ? 'p-2.5 sm:p-3.5 gap-1 sm:gap-1.5' : 'p-3.5 gap-1.5'
          )}
        >
          {/* Row 1: Shop Name & Rating Badge */}
          <div className="flex items-center justify-between gap-2">
            <h3
              className={cn(
                'font-bold text-foreground truncate group-hover:text-primary transition-colors',
                compactMobile ? 'text-sm sm:text-base' : 'text-base'
              )}
            >
              {vendor.shopName || vendor.name}
            </h3>

            {ratingAverage ? (
              <div className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[11px] sm:text-xs font-bold shrink-0 shadow-sm">
                <span>{ratingAverage}</span>
                <Star className="h-2.5 w-2.5 sm:h-3 sm:w-3 fill-current" />
              </div>
            ) : (
              <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded font-medium shrink-0">
                New
              </span>
            )}
          </div>

          {/* Compact mobile-only Category + ETA/Distance meta row */}
          {compactMobile && (
            <div className="flex sm:hidden items-center gap-1.5 text-[11px] text-muted-foreground truncate">
              {vendor.category && (
                <span className="font-medium text-foreground/80 truncate">{vendor.category}</span>
              )}
              {vendor.category && <span className="text-border">•</span>}
              <span className="inline-flex items-center gap-0.5 shrink-0">
                <Clock className="h-3 w-3 text-amber-500" />
                {etaString}
              </span>
              {distanceKm && (
                <span className="shrink-0">• {distanceKm}</span>
              )}
            </div>
          )}

          {/* Row 2: About / Description (strictly 1 line on compact mobile, no fallback) */}
          {renderDescription()}

          {/* Row 3: Minimum Order & Delivery Details Footer */}
          <div
            className={cn(
              'mt-auto border-t border-border/40 flex items-center justify-between text-[11px] text-muted-foreground',
              compactMobile ? 'pt-1.5 sm:pt-2' : 'pt-2'
            )}
          >
            <div className="flex items-center gap-1">
              <Utensils className="h-3 w-3 text-primary/70" />
              <span>Min. Order: ₹{vendor.minOrderAmount || 50}</span>
            </div>

            {ratingCount > 0 && (
              <span className="text-[10px] text-muted-foreground">
                ({ratingCount} {ratingCount === 1 ? 'review' : 'reviews'})
              </span>
            )}
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}
