export const uiTokens = {
  radius: {
    sm: "rounded-lg",
    md: "rounded-xl",
    lg: "rounded-2xl",
  },
  focusRing:
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80 focus-visible:ring-offset-1 focus-visible:ring-offset-[#161114]",
  modalSurface:
    "border border-[#9b744f]/55 bg-linear-to-b from-[#231b1f] to-[#171217] shadow-[inset_0_1px_0_rgba(255,232,198,0.12),0_24px_64px_rgba(4,2,6,0.78)]",
  panelBase: "border transition-colors",
  sectionLabel: "text-[13px] font-semibold tracking-tight text-[#cbbca8]",
  helperText: "text-[13px] text-[#b4a390]",
  inputBase:
    "w-full bg-[#191418] border px-3 py-2 text-sm text-[#f5ebd8] placeholder:text-[#8f7f70] outline-none transition-colors duration-150",
  shadow: {
    panelInset: "shadow-[inset_0_1px_0_rgba(255,232,198,0.1)]",
    insetHighlight: "shadow-[inset_0_1px_0_rgba(255,232,198,0.08)]",
    cardGlow: "shadow-[0_10px_24px_rgba(4,2,6,0.45)]",
  },
  mutedText: "text-[#cbbca8]",
  dimText: "text-[#a49380]",
} as const;
