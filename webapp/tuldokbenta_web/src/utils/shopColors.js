// utils/shopColors.js
// Deterministic 8-color palette shared across multi-shop calendars
// (AttendanceCalendar and ScheduleCalendar) so each shop keeps the same color.

export const SHOP_PALETTE = [
  {
    chip: "bg-blue-100 text-blue-900 border-blue-200 hover:bg-blue-200/80 dark:bg-blue-900/50 dark:text-blue-100 dark:border-blue-700 dark:hover:bg-blue-900/80",
    dot: "bg-blue-500",
    badge: "bg-blue-200/70 text-blue-900 dark:bg-blue-800/80 dark:text-blue-100",
  },
  {
    chip: "bg-emerald-100 text-emerald-900 border-emerald-200 hover:bg-emerald-200/80 dark:bg-emerald-900/50 dark:text-emerald-100 dark:border-emerald-700 dark:hover:bg-emerald-900/80",
    dot: "bg-emerald-500",
    badge:
      "bg-emerald-200/70 text-emerald-900 dark:bg-emerald-800/80 dark:text-emerald-100",
  },
  {
    chip: "bg-purple-100 text-purple-900 border-purple-200 hover:bg-purple-200/80 dark:bg-purple-900/50 dark:text-purple-100 dark:border-purple-700 dark:hover:bg-purple-900/80",
    dot: "bg-purple-500",
    badge:
      "bg-purple-200/70 text-purple-900 dark:bg-purple-800/80 dark:text-purple-100",
  },
  {
    chip: "bg-amber-100 text-amber-900 border-amber-200 hover:bg-amber-200/80 dark:bg-amber-900/50 dark:text-amber-100 dark:border-amber-700 dark:hover:bg-amber-900/80",
    dot: "bg-amber-500",
    badge:
      "bg-amber-200/70 text-amber-900 dark:bg-amber-800/80 dark:text-amber-100",
  },
  {
    chip: "bg-rose-100 text-rose-900 border-rose-200 hover:bg-rose-200/80 dark:bg-rose-900/50 dark:text-rose-100 dark:border-rose-700 dark:hover:bg-rose-900/80",
    dot: "bg-rose-500",
    badge: "bg-rose-200/70 text-rose-900 dark:bg-rose-800/80 dark:text-rose-100",
  },
  {
    chip: "bg-cyan-100 text-cyan-900 border-cyan-200 hover:bg-cyan-200/80 dark:bg-cyan-900/50 dark:text-cyan-100 dark:border-cyan-700 dark:hover:bg-cyan-900/80",
    dot: "bg-cyan-500",
    badge: "bg-cyan-200/70 text-cyan-900 dark:bg-cyan-800/80 dark:text-cyan-100",
  },
  {
    chip: "bg-indigo-100 text-indigo-900 border-indigo-200 hover:bg-indigo-200/80 dark:bg-indigo-900/50 dark:text-indigo-100 dark:border-indigo-700 dark:hover:bg-indigo-900/80",
    dot: "bg-indigo-500",
    badge:
      "bg-indigo-200/70 text-indigo-900 dark:bg-indigo-800/80 dark:text-indigo-100",
  },
  {
    chip: "bg-teal-100 text-teal-900 border-teal-200 hover:bg-teal-200/80 dark:bg-teal-900/50 dark:text-teal-100 dark:border-teal-700 dark:hover:bg-teal-900/80",
    dot: "bg-teal-500",
    badge: "bg-teal-200/70 text-teal-900 dark:bg-teal-800/80 dark:text-teal-100",
  },
];

export const sortShopsForPalette = (shops = []) =>
  [...shops].sort(
    (a, b) =>
      (a.name || "").localeCompare(b.name || "") || Number(a.id) - Number(b.id)
  );

export const buildShopColorMap = (shops = []) => {
  const sortedShops = sortShopsForPalette(shops);
  const byId = new Map();
  sortedShops.forEach((shop, idx) => {
    byId.set(Number(shop.id), SHOP_PALETTE[idx % SHOP_PALETTE.length]);
  });

  const colorForShop = (shopId) => {
    const numericId = Number(shopId) || 0;
    return (
      byId.get(numericId) ??
      SHOP_PALETTE[Math.abs(numericId) % SHOP_PALETTE.length]
    );
  };

  return { sortedShops, colorForShop };
};
