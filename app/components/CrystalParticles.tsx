"use client";

import React, { useEffect, useRef } from "react";
import { useReducedMotion } from "../hooks/useReducedMotion";

const PARTICLE_COUNT = 34;
const MOBILE_PARTICLE_COUNT = 14;
const FRAME_INTERVAL_MS = 45;
const COLORS = [
  "rgba(167, 139, 250, 0.72)",  // luminous violet
  "rgba(34, 211, 238, 0.56)",   // electric cyan
  "rgba(251, 191, 36, 0.48)",   // molten gold spark
  "rgba(216, 180, 254, 0.45)",  // crystal lavender
  "rgba(129, 140, 248, 0.5)",   // cosmic indigo
];

interface Particle {
  x: number;
  y: number;
  size: number;
  speedX: number;
  speedY: number;
  rotation: number;
  rotationSpeed: number;
  color: string;
  opacity: number;
  opacityDir: number;
}

function createParticle(w: number, h: number): Particle {
  return {
    x: Math.random() * w,
    y: Math.random() * h,
    size: 1 + Math.random() * 3,
    speedX: (Math.random() - 0.5) * 0.3,
    speedY: -0.15 - Math.random() * 0.3,
    rotation: Math.random() * Math.PI * 2,
    rotationSpeed: (Math.random() - 0.5) * 0.02,
    color: COLORS[Math.floor(Math.random() * COLORS.length)],
    opacity: 0.1 + Math.random() * 0.4,
    opacityDir: Math.random() > 0.5 ? 0.003 : -0.003,
  };
}

export const CrystalParticles = React.memo(function CrystalParticles() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animRef = useRef<number>(0);
  const particlesRef = useRef<Particle[]>([]);
  const { motionReady, reducedMotion } = useReducedMotion();

  useEffect(() => {
    if (!motionReady || reducedMotion) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    let lastDrawAt = 0;
    let canvasWidth = 0;
    let canvasHeight = 0;
    let isIntersecting = typeof IntersectionObserver === "undefined";
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    const getParticleCount = () => window.innerWidth < 768 ? MOBILE_PARTICLE_COUNT : PARTICLE_COUNT;
    const seedParticles = () => {
      particlesRef.current = Array.from({ length: getParticleCount() }, () =>
        createParticle(canvasWidth, canvasHeight)
      );
    };
    const resizeImmediate = () => {
      canvasWidth = window.innerWidth;
      canvasHeight = window.innerHeight;
      canvas.width = Math.floor(canvasWidth * pixelRatio);
      canvas.height = Math.floor(canvasHeight * pixelRatio);
      canvas.style.width = `${canvasWidth}px`;
      canvas.style.height = `${canvasHeight}px`;
      ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      seedParticles();
    };
    const resize = () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(resizeImmediate, 150);
    };
    resizeImmediate();
    window.addEventListener("resize", resize);

    const draw = (timestamp: number) => {
      if (document.hidden || !isIntersecting) {
        animRef.current = 0;
        return;
      }
      if (timestamp - lastDrawAt < FRAME_INTERVAL_MS) {
        animRef.current = requestAnimationFrame(draw);
        return;
      }
      lastDrawAt = timestamp;
      ctx.clearRect(0, 0, canvasWidth, canvasHeight);
      const particles = particlesRef.current;

      for (const p of particles) {
        p.x += p.speedX;
        p.y += p.speedY;
        p.rotation += p.rotationSpeed;
        p.opacity += p.opacityDir;

        if (p.opacity > 0.5 || p.opacity < 0.05) p.opacityDir *= -1;

        if (p.y < -10 || p.x < -10 || p.x > canvasWidth + 10) {
          Object.assign(p, createParticle(canvasWidth, canvasHeight));
          p.y = canvasHeight + 5;
        }

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.globalAlpha = p.opacity;

        // Diamond/crystal shape
        ctx.beginPath();
        ctx.moveTo(0, -p.size);
        ctx.lineTo(p.size * 0.6, 0);
        ctx.lineTo(0, p.size);
        ctx.lineTo(-p.size * 0.6, 0);
        ctx.closePath();
        ctx.fillStyle = p.color;
        ctx.fill();

        // Inner glow
        ctx.globalAlpha = p.opacity * 0.3;
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.3, 0, Math.PI * 2);
        ctx.fillStyle = "white";
        ctx.fill();

        ctx.restore();
      }

      animRef.current = requestAnimationFrame(draw);
    };

    const start = () => {
      if (!document.hidden && isIntersecting && animRef.current === 0) {
        animRef.current = requestAnimationFrame(draw);
      }
    };
    const stop = () => {
      if (animRef.current !== 0) {
        cancelAnimationFrame(animRef.current);
        animRef.current = 0;
      }
    };
    const syncActivity = () => {
      if (document.hidden || !isIntersecting) {
        stop();
      } else {
        start();
      }
    };
    const observer = typeof IntersectionObserver === "undefined"
      ? null
      : new IntersectionObserver(([entry]) => {
          isIntersecting = entry?.isIntersecting ?? false;
          syncActivity();
        });

    observer?.observe(canvas);
    document.addEventListener("visibilitychange", syncActivity);
    syncActivity();

    return () => {
      stop();
      observer?.disconnect();
      if (resizeTimer) clearTimeout(resizeTimer);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", syncActivity);
    };
  }, [motionReady, reducedMotion]);

  if (!motionReady || reducedMotion) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-0 transform-gpu"
      style={{ opacity: 0.68 }}
    />
  );
});
