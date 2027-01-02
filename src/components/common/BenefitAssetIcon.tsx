'use client';

import React, { useState } from 'react';

interface BenefitAssetIconProps {
  src: string;
  alt: string;
  size?: number;
  className?: string;
  fallback: React.ReactNode;
}

export default function BenefitAssetIcon({
  src,
  alt,
  size = 32,
  className = 'w-8 h-8 object-contain select-none',
  fallback,
}: BenefitAssetIconProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return <>{fallback}</>;
  }

  return (
    <img
      src={src}
      alt={alt}
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
