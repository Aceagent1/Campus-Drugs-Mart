"use client";

import { useEffect } from "react";
import type { Product } from "@/types";
import { useShop } from "./store";

/** Records a product view for the home-page "Recently viewed" rail. */
export function MarkViewed({ product }: { product: Product }) {
  const { markViewed } = useShop();

  useEffect(() => {
    markViewed(product);
  }, [product, markViewed]);

  return null;
}
