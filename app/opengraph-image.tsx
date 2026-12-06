import { ImageResponse } from 'next/og';

export const alt = 'LORE - Linea Mining Game';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const runtime = 'nodejs';

export default async function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'linear-gradient(165deg, #0f0a1e 0%, #1e1b4b 50%, #0f0a1e 100%)',
          fontFamily: 'system-ui, sans-serif',
        }}
      >
        {/* Crystal accent (Satori-safe SVG polygon) */}
        <svg
          width="120"
          height="160"
          viewBox="0 0 120 160"
          style={{
            position: 'absolute',
            top: 80,
            left: '50%',
            transform: 'translateX(-50%)',
            opacity: 0.9,
          }}
        >
          <defs>
            <linearGradient id="loreCrystalGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#c4b5fd" />
              <stop offset="50%" stopColor="#8b5cf6" />
              <stop offset="100%" stopColor="#5b21b6" />
            </linearGradient>
          </defs>
          <polygon points="60,0 120,160 0,160" fill="url(#loreCrystalGrad)" />
        </svg>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <div
            style={{
              fontSize: 96,
              fontWeight: 900,
              color: 'white',
              letterSpacing: '0px',
              textShadow: '0 0 40px rgba(139, 92, 246, 0.5)',
            }}
          >
            LORE
          </div>
          <div
            style={{
              fontSize: 32,
              color: '#a78bfa',
              fontWeight: 600,
              letterSpacing: '4px',
            }}
          >
            LINEA MINING GAME
          </div>
          <div
            style={{
              fontSize: 24,
              color: 'rgba(255,255,255,0.6)',
              marginTop: 8,
            }}
          >
            Mine / Play / Claim
          </div>
        </div>
      </div>
    ),
    { ...size }
  );
}
