"use client";

import type { VictoryCardKind } from "./kaelPreferences";

export interface VictoryCardRenderSpec {
  kind: VictoryCardKind;
  imageSrc: string;
  amountText: string;
  tagline: string;
  plaqueCenterYRatio: number;
  plaqueMaxWidthRatio: number;
  amountFill: string;
  amountGlow: string;
  auraPrimary: string;
  auraSecondary: string;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load card asset: ${src}`));
    img.src = src;
  });
}

/**
 * Composites a crisp 960x1200 collectible PNG of the player's sculpted 3D Victory Card
 * with their live payout engraved on the lower stone plaque, ready for instant clipboard
 * paste into X or 1-click download.
 */
export async function renderVictoryCardPngBlob(spec: VictoryCardRenderSpec): Promise<Blob> {
  if (typeof document === "undefined") {
    throw new Error("Canvas rendering requires a browser environment");
  }
  const canvas = document.createElement("canvas");
  const W = 960;
  const H = 1200;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas context unavailable");

  // 1. Rich obsidian cavern backdrop + dual radial aura behind sculpted card
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, "#100c16");
  bgGrad.addColorStop(0.5, "#09070d");
  bgGrad.addColorStop(1, "#140e1a");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  const aura1 = ctx.createRadialGradient(W * 0.5, H * 0.44, 40, W * 0.5, H * 0.44, 480);
  aura1.addColorStop(0, spec.auraPrimary);
  aura1.addColorStop(0.55, spec.auraSecondary);
  aura1.addColorStop(1, "rgba(9, 7, 13, 0)");
  ctx.fillStyle = aura1;
  ctx.fillRect(0, 0, W, H);

  // Subtle ambient crystal sparks in background
  ctx.save();
  for (let i = 0; i < 26; i++) {
    const sx = ((i * 197 + 83) % (W - 80)) + 40;
    const sy = ((i * 271 + 61) % (H - 120)) + 60;
    const sr = (i % 3) + 1.4;
    ctx.globalAlpha = 0.18 + (i % 4) * 0.11;
    ctx.fillStyle = i % 2 === 0 ? spec.amountFill : "#ffffff";
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // 2. Sculpted transparent card with physical 3D shadow
  const cardImg = await loadImage(spec.imageSrc);
  const maxCardW = 730;
  const maxCardH = 1040;
  const scale = Math.min(maxCardW / cardImg.naturalWidth, maxCardH / cardImg.naturalHeight);
  const cardW = Math.round(cardImg.naturalWidth * scale);
  const cardH = Math.round(cardImg.naturalHeight * scale);
  const cardX = Math.round((W - cardW) / 2);
  const cardY = Math.round((H - cardH) / 2) - 18;

  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.88)";
  ctx.shadowBlur = 46;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 26;
  ctx.drawImage(cardImg, cardX, cardY, cardW, cardH);
  ctx.restore();

  // 3. Live payout + clean collectible stamp directly on the hand-painted dark stone plaque
  const cleanAmount = spec.amountText.replace(/^\+/, "").trim();
  const plaqueCenterX = cardX + cardW / 2;
  const plaqueCenterY = cardY + cardH * spec.plaqueCenterYRatio;
  const maxTextW = cardW * spec.plaqueMaxWidthRatio;

  const headline = `+${cleanAmount} LINEA`;
  let fontSize = 54;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  while (fontSize > 28) {
    ctx.font = `900 ${fontSize}px Georgia, "Times New Roman", serif`;
    if (ctx.measureText(headline).width <= maxTextW) break;
    fontSize -= 2;
  }

  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.96)";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = spec.amountFill;
  ctx.fillText(headline, plaqueCenterX, plaqueCenterY - 14);
  ctx.shadowColor = spec.amountGlow;
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 0;
  ctx.fillText(headline, plaqueCenterX, plaqueCenterY - 14);
  ctx.restore();

  // Subtle ornamental divider line
  ctx.save();
  const divW = Math.min(220, maxTextW * 0.56);
  const divY = plaqueCenterY + 18;
  const divGrad = ctx.createLinearGradient(plaqueCenterX - divW / 2, divY, plaqueCenterX + divW / 2, divY);
  divGrad.addColorStop(0, "rgba(255,255,255,0)");
  divGrad.addColorStop(0.5, spec.amountFill);
  divGrad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.globalAlpha = 0.52;
  ctx.fillStyle = divGrad;
  ctx.fillRect(plaqueCenterX - divW / 2, divY, divW, 1.5);
  ctx.restore();

  // Clean hype tagline (NO epoch / tile clutter)
  ctx.save();
  ctx.font = `700 18px Georgia, "Times New Roman", serif`;
  ctx.fillStyle = "rgba(236, 224, 206, 0.92)";
  ctx.shadowColor = "rgba(0, 0, 0, 0.95)";
  ctx.shadowBlur = 6;
  ctx.fillText(spec.tagline, plaqueCenterX, plaqueCenterY + 38, maxTextW);
  ctx.restore();

  // Bottom discreet domain watermark
  ctx.save();
  ctx.font = `700 20px Georgia, "Times New Roman", serif`;
  ctx.fillStyle = "rgba(220, 204, 180, 0.72)";
  ctx.fillText("PLAYLORE.XYZ  ·  ON-CHAIN MINING ON LINEA", W / 2, H - 42);
  ctx.restore();

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Failed to encode victory card PNG"));
    }, "image/png");
  });
}
