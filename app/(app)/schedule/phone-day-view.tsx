"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * A week doesn't fit a phone: only three days show and today can be off-screen. When the calendar is
 * opened on a small screen without a view having been chosen, switch to that day's Day view.
 */
export function PhoneDayView({ date }: { date: string }) {
  const router = useRouter();
  useEffect(() => {
    if (window.matchMedia("(max-width: 639px)").matches) router.replace(`/schedule?view=day&date=${date}`);
  }, [router, date]);
  return null;
}
