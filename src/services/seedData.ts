import { assetRepository } from './storage/assetRepository';
import { BackgroundAsset, CharacterAsset, SceneConfig, ImportedStoryRecord } from '../types/vn';

/**
 * Creates high-fidelity SVG graphic strings and converts them to Blob instances.
 * This guarantees pristine visual assets on first launch with zero network latency.
 */

function createSvgBlob(svgContent: string): Blob {
  return new Blob([svgContent], { type: 'image/svg+xml' });
}

// -------------------------------------------------------------
// Background Visuals
// -------------------------------------------------------------

function generateGreatHallSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720">
    <defs>
      <linearGradient id="skyGrad" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#05081c"/>
        <stop offset="60%" stop-color="#0d1b3e"/>
        <stop offset="100%" stop-color="#1b2a59"/>
      </linearGradient>
      <linearGradient id="stoneWall" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#14141d"/>
        <stop offset="30%" stop-color="#22232e"/>
        <stop offset="70%" stop-color="#2a2b38"/>
        <stop offset="100%" stop-color="#161720"/>
      </linearGradient>
      <radialGradient id="candleGlow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#fff8db" stop-opacity="0.9"/>
        <stop offset="30%" stop-color="#ffb834" stop-opacity="0.5"/>
        <stop offset="100%" stop-color="#ff8c00" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="tableGrad" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#3d2314"/>
        <stop offset="100%" stop-color="#1c1008"/>
      </linearGradient>
      <linearGradient id="windowGlow" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#5c82cc" stop-opacity="0.4"/>
        <stop offset="100%" stop-color="#1d2f59" stop-opacity="0.05"/>
      </linearGradient>
    </defs>

    <!-- Starry Enchanted Ceiling -->
    <rect width="1280" height="400" fill="url(#skyGrad)"/>
    <g fill="#ffffff" opacity="0.8">
      <circle cx="120" cy="60" r="1.5"/><circle cx="280" cy="40" r="2"/><circle cx="450" cy="90" r="1"/>
      <circle cx="620" cy="50" r="2.5"/><circle cx="780" cy="70" r="1.5"/><circle cx="940" cy="45" r="2"/>
      <circle cx="1120" cy="80" r="1.2"/><circle cx="200" cy="120" r="1.8"/><circle cx="350" cy="140" r="1.2"/>
      <circle cx="530" cy="110" r="2"/><circle cx="700" cy="130" r="1"/><circle cx="880" cy="115" r="2"/>
      <circle cx="1040" cy="135" r="1.5"/><circle cx="150" cy="200" r="1"/><circle cx="390" cy="220" r="1.8"/>
      <circle cx="610" cy="190" r="1.2"/><circle cx="830" cy="210" r="2"/><circle cx="1010" cy="180" r="1.5"/>
    </g>

    <!-- Grand Gothic Arches & Stone Backing -->
    <path d="M0 720 L0 300 Q320 180 640 180 Q960 180 1280 300 L1280 720 Z" fill="url(#stoneWall)"/>
    
    <!-- Stained Arched Windows -->
    <g opacity="0.6">
      <path d="M160 380 Q220 260 280 380 L280 500 L160 500 Z" fill="url(#windowGlow)"/>
      <path d="M520 340 Q580 230 640 340 L640 470 L520 470 Z" fill="url(#windowGlow)"/>
      <path d="M880 340 Q940 230 1000 340 L1000 470 L880 470 Z" fill="url(#windowGlow)"/>
    </g>

    <!-- Giant Stone Pillars -->
    <rect x="60" y="200" width="80" height="520" fill="#1b1b24"/>
    <rect x="75" y="200" width="50" height="520" fill="#2d2d3c"/>
    <rect x="1140" y="200" width="80" height="520" fill="#1b1b24"/>
    <rect x="1155" y="200" width="50" height="520" fill="#2d2d3c"/>
    <rect x="360" y="260" width="60" height="460" fill="#22222d"/>
    <rect x="860" y="260" width="60" height="460" fill="#22222d"/>

    <!-- Stone Floor with perspective tiles -->
    <path d="M0 550 L1280 550 L1280 720 L0 720 Z" fill="#181820"/>
    <path d="M0 720 L350 550 M320 720 L550 550 M640 720 L640 550 M960 720 L730 550 M1280 720 L930 550" stroke="#2a2a35" stroke-width="2" opacity="0.5"/>

    <!-- Long Wooden Feast Tables -->
    <polygon points="120,600 450,560 450,620 100,680" fill="url(#tableGrad)"/>
    <polygon points="1160,600 830,560 830,620 1180,680" fill="url(#tableGrad)"/>

    <!-- Floating Candles Clusters -->
    ${[
      [200, 160], [280, 210], [360, 140], [440, 230], [520, 150], [600, 190],
      [680, 130], [760, 210], [840, 160], [920, 240], [1000, 170], [1080, 220],
      [320, 290], [500, 270], [660, 310], [820, 280], [980, 320]
    ].map(([x, y]) => `
      <g>
        <circle cx="${x}" cy="${y}" r="28" fill="url(#candleGlow)"/>
        <rect x="${x - 3}" y="${y - 4}" width="6" height="22" rx="2" fill="#fdf0d5"/>
        <ellipse cx="${x}" cy="${y - 6}" rx="3" ry="7" fill="#ff9900"/>
        <ellipse cx="${x}" cy="${y - 5}" rx="1.5" ry="4" fill="#ffffff"/>
      </g>
    `).join('')}

    <!-- Cinematic Vignette -->
    <rect width="1280" height="720" fill="none" stroke="#06070c" stroke-width="60" opacity="0.4"/>
  </svg>`;
}

function generateBedroomNightSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720">
    <defs>
      <linearGradient id="dormWall" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#0a1215"/>
        <stop offset="60%" stop-color="#111d1e"/>
        <stop offset="100%" stop-color="#192827"/>
      </linearGradient>
      <radialGradient id="fireGlow" cx="20%" cy="80%" r="65%">
        <stop offset="0%" stop-color="#ff7b2b" stop-opacity="0.8"/>
        <stop offset="40%" stop-color="#d44d18" stop-opacity="0.3"/>
        <stop offset="100%" stop-color="#0a1215" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="moonGlow" cx="80%" cy="30%" r="50%">
        <stop offset="0%" stop-color="#8bb9e5" stop-opacity="0.6"/>
        <stop offset="50%" stop-color="#2a4566" stop-opacity="0.2"/>
        <stop offset="100%" stop-color="#0a1215" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="woodFloor" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#201713"/>
        <stop offset="100%" stop-color="#0d0907"/>
      </linearGradient>
      <linearGradient id="emeraldDrapes" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#082b20"/>
        <stop offset="50%" stop-color="#144d3b"/>
        <stop offset="100%" stop-color="#0a3225"/>
      </linearGradient>
    </defs>

    <!-- Wall Base -->
    <rect width="1280" height="520" fill="url(#dormWall)"/>
    <rect y="520" width="1280" height="200" fill="url(#woodFloor)"/>

    <!-- Moonlight Arch Window (Right) -->
    <g>
      <path d="M850 100 Q1000 30 1150 100 L1150 450 L850 450 Z" fill="#081426"/>
      <!-- Moon & Rain silhouette -->
      <circle cx="1020" cy="180" r="45" fill="#e8f3ff" opacity="0.9"/>
      <circle cx="1040" cy="170" r="45" fill="#081426"/>
      <path d="M850 450 L1150 450" stroke="#162c4a" stroke-width="12"/>
      <line x1="1000" y1="50" x2="1000" y2="450" stroke="#162c4a" stroke-width="8"/>
      <line x1="850" y1="260" x2="1150" y2="260" stroke="#162c4a" stroke-width="8"/>
    </g>

    <!-- Moonlight Ray -->
    <polygon points="1000,100 1200,720 700,720 900,200" fill="url(#moonGlow)"/>

    <!-- Arched Stone Fireplace (Left) -->
    <g>
      <path d="M80 280 Q220 210 360 280 L360 560 L80 560 Z" fill="#1e1f24"/>
      <path d="M130 360 Q220 310 310 360 L310 560 L130 560 Z" fill="#0d0e12"/>
      <!-- Glowing Fire Logs -->
      <polygon points="180,520 220,440 260,520" fill="#ff4d00"/>
      <polygon points="195,520 220,460 245,520" fill="#ffb703"/>
      <circle cx="220" cy="480" r="16" fill="#fff3b0"/>
    </g>

    <!-- Fireplace Warm Ambient Glow -->
    <rect width="1280" height="720" fill="url(#fireGlow)"/>

    <!-- Four Poster Bed Drapes (Center-Left) -->
    <rect x="420" y="160" width="340" height="20" fill="#0b0b0e"/>
    <path d="M420 170 Q450 360 410 560 L380 560 Q420 350 420 170 Z" fill="url(#emeraldDrapes)"/>
    <path d="M740 170 Q710 360 760 560 L780 560 Q730 350 740 170 Z" fill="url(#emeraldDrapes)"/>
    <rect x="440" y="380" width="290" height="150" fill="#0f3427" rx="8"/>
    <ellipse cx="500" cy="370" rx="45" ry="25" fill="#e9edc9" opacity="0.6"/>
    <ellipse cx="660" cy="370" rx="45" ry="25" fill="#e9edc9" opacity="0.6"/>

    <!-- Study Desk & Candlestick (Right Foreground) -->
    <polygon points="980,560 1260,560 1280,720 920,720" fill="#1f140e"/>
    <rect x="1060" y="500" width="8" height="40" fill="#d4af37"/>
    <ellipse cx="1064" cy="495" rx="18" ry="18" fill="#ffbb33" opacity="0.7"/>
    <ellipse cx="1064" cy="495" rx="4" ry="9" fill="#fffbdf"/>

    <!-- Shadow Vignette -->
    <rect width="1280" height="720" fill="none" stroke="#030508" stroke-width="40" opacity="0.6"/>
  </svg>`;
}

function generatePotionsDungeonSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720">
    <defs>
      <linearGradient id="dungeonStone" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#0c120f"/>
        <stop offset="100%" stop-color="#141c18"/>
      </linearGradient>
      <radialGradient id="cauldronGlow" cx="50%" cy="75%" r="60%">
        <stop offset="0%" stop-color="#38b000" stop-opacity="0.8"/>
        <stop offset="40%" stop-color="#007200" stop-opacity="0.3"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="potionGlow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#a7c957"/>
        <stop offset="100%" stop-color="#386641"/>
      </radialGradient>
    </defs>

    <rect width="1280" height="720" fill="url(#dungeonStone)"/>

    <!-- Subterranean Vaulted Arches -->
    <path d="M0 450 Q320 220 640 450 Q960 220 1280 450 L1280 720 L0 720 Z" fill="#080c0a"/>
    <path d="M200 480 Q640 260 1080 480 L1080 720 L200 720 Z" fill="#0f1713"/>

    <!-- Potion Shelves -->
    <rect x="80" y="220" width="360" height="12" fill="#2d372e"/>
    <rect x="80" y="320" width="360" height="12" fill="#2d372e"/>
    <rect x="840" y="220" width="360" height="12" fill="#2d372e"/>
    <rect x="840" y="320" width="360" height="12" fill="#2d372e"/>

    <!-- Glowing Flasks on Shelves -->
    ${[
      [120, 200, '#52b788'], [160, 195, '#9d4edd'], [200, 202, '#00b4d8'], [240, 197, '#ffb703'], [290, 200, '#e63946'],
      [140, 300, '#06d6a0'], [210, 296, '#ff006e'], [280, 301, '#8338ec'], [340, 298, '#3a86ff'],
      [880, 200, '#38b000'], [930, 196, '#7209b7'], [980, 202, '#48cae4'], [1030, 198, '#f72585'],
      [900, 300, '#4cc9f0'], [960, 297, '#57cc99'], [1020, 301, '#ffaa00'], [1080, 295, '#b5179e']
    ].map(([x, y, color]) => `
      <g>
        <rect x="${Number(x) + 4}" y="${Number(y) - 10}" width="6" height="10" fill="#abb" opacity="0.8"/>
        <path d="M${x} ${y} L${Number(x) + 14} ${y} L${Number(x) + 20} ${Number(y) + 20} L${Number(x) - 6} ${Number(y) + 20} Z" fill="${color}" opacity="0.9"/>
      </g>
    `).join('')}

    <!-- Giant Heavy Iron Cauldron in Center -->
    <ellipse cx="640" cy="580" rx="140" ry="25" fill="#050806"/>
    <path d="M500 580 Q640 730 780 580 Z" fill="#111814"/>
    <ellipse cx="640" cy="580" rx="130" ry="20" fill="url(#potionGlow)"/>

    <!-- Bubbles -->
    <circle cx="610" cy="565" r="9" fill="#d8f3dc" opacity="0.8"/>
    <circle cx="670" cy="560" r="14" fill="#b7e4c7" opacity="0.7"/>
    <circle cx="640" cy="545" r="7" fill="#ffffff" opacity="0.9"/>
    <circle cx="580" cy="520" r="6" fill="#74c69d" opacity="0.5"/>
    <circle cx="690" cy="510" r="8" fill="#52b788" opacity="0.6"/>

    <!-- Green Ambient Atmosphere -->
    <rect width="1280" height="720" fill="url(#cauldronGlow)"/>
  </svg>`;
}

function generateForbiddenForestSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720">
    <defs>
      <linearGradient id="forestSky" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#020814"/>
        <stop offset="60%" stop-color="#091a2e"/>
        <stop offset="100%" stop-color="#112d42"/>
      </linearGradient>
      <radialGradient id="fullMoon" cx="45%" cy="30%" r="50%">
        <stop offset="0%" stop-color="#ffffff"/>
        <stop offset="40%" stop-color="#d4eaf7"/>
        <stop offset="80%" stop-color="#3f88c5" stop-opacity="0.3"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="groundMist" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#244a5f" stop-opacity="0.1"/>
        <stop offset="70%" stop-color="#4682b4" stop-opacity="0.35"/>
        <stop offset="100%" stop-color="#07131b"/>
      </linearGradient>
    </defs>

    <rect width="1280" height="720" fill="url(#forestSky)"/>

    <!-- Radiant Full Moon behind twisted branches -->
    <circle cx="640" cy="200" r="180" fill="url(#fullMoon)"/>
    <circle cx="640" cy="200" r="65" fill="#f4f9ff"/>

    <!-- Deep Background Silhouetted Trees -->
    <path d="M80 720 L140 180 L200 720 Z" fill="#071520" opacity="0.7"/>
    <path d="M300 720 L360 220 L420 720 Z" fill="#071520" opacity="0.7"/>
    <path d="M850 720 L910 160 L970 720 Z" fill="#071520" opacity="0.7"/>
    <path d="M1060 720 L1120 240 L1180 720 Z" fill="#071520" opacity="0.7"/>

    <!-- Midground Gnarled Trunks & Roots -->
    <path d="M-40 720 L40 0 L120 0 L220 720 Z" fill="#060e14"/>
    <path d="M1080 720 L1180 0 L1260 0 L1320 720 Z" fill="#060e14"/>
    <path d="M520 720 Q560 380 500 0 L560 0 Q640 400 600 720 Z" fill="#04090d"/>

    <!-- Hanging Moss & Twisted Branches -->
    <path d="M80 180 Q240 280 400 150 Q480 320 540 220" stroke="#04090d" stroke-width="16" fill="none"/>
    <path d="M1200 180 Q1050 260 900 140 Q820 300 760 210" stroke="#04090d" stroke-width="16" fill="none"/>

    <!-- Ground & Mist -->
    <rect y="500" width="1280" height="220" fill="url(#groundMist)"/>
    <ellipse cx="640" cy="680" rx="680" ry="90" fill="#03080c"/>

    <!-- Bioluminescent Spores -->
    ${[
      [320, 540], [420, 480], [520, 590], [680, 520], [780, 560], [880, 490], [980, 570]
    ].map(([x, y]) => `
      <circle cx="${x}" cy="${y}" r="14" fill="#64dfdf" opacity="0.3"/>
      <circle cx="${x}" cy="${y}" r="3" fill="#ffffff"/>
    `).join('')}
  </svg>`;
}

function generateHospitalWingSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720">
    <defs>
      <linearGradient id="hospStone" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#0e131d"/>
        <stop offset="50%" stop-color="#18202d"/>
        <stop offset="100%" stop-color="#212a38"/>
      </linearGradient>
      <linearGradient id="moonlightBeam" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#cde2fe" stop-opacity="0.45"/>
        <stop offset="60%" stop-color="#7fa4cf" stop-opacity="0.15"/>
        <stop offset="100%" stop-color="#18202d" stop-opacity="0"/>
      </linearGradient>
      <radialGradient id="lampGlow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#ffeedb" stop-opacity="0.85"/>
        <stop offset="30%" stop-color="#ffb259" stop-opacity="0.4"/>
        <stop offset="100%" stop-color="#ff8400" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="screenGrad" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#e2e8f0"/>
        <stop offset="50%" stop-color="#f8fafc"/>
        <stop offset="100%" stop-color="#cbd5e1"/>
      </linearGradient>
    </defs>

    <!-- Hospital Chamber Walls & Flagstones -->
    <rect width="1280" height="520" fill="url(#hospStone)"/>
    <rect y="520" width="1280" height="200" fill="#141822"/>

    <!-- High Gothic Mullioned Windows with Night Sky -->
    <g opacity="0.85">
      <path d="M220 320 Q310 140 400 320 L400 480 L220 480 Z" fill="#090f1a"/>
      <path d="M550 300 Q640 120 730 300 L730 480 L550 480 Z" fill="#090f1a"/>
      <path d="M880 320 Q970 140 1060 320 L1060 480 L880 480 Z" fill="#090f1a"/>
      <!-- Window Tracery -->
      <line x1="310" y1="180" x2="310" y2="480" stroke="#253245" stroke-width="6"/>
      <line x1="220" y1="360" x2="400" y2="360" stroke="#253245" stroke-width="6"/>
      <line x1="640" y1="160" x2="640" y2="480" stroke="#253245" stroke-width="6"/>
      <line x1="550" y1="350" x2="730" y2="350" stroke="#253245" stroke-width="6"/>
      <line x1="970" y1="180" x2="970" y2="480" stroke="#253245" stroke-width="6"/>
      <line x1="880" y1="360" x2="1060" y2="360" stroke="#253245" stroke-width="6"/>
    </g>

    <!-- Pale Moonlight Filtering through Center Window -->
    <polygon points="640,160 880,720 320,720 600,240" fill="url(#moonlightBeam)"/>

    <!-- Distant Hospital Screen Partition -->
    <rect x="780" y="320" width="16" height="300" fill="#475569"/>
    <rect x="796" y="340" width="180" height="260" rx="4" fill="url(#screenGrad)" opacity="0.85"/>
    <rect x="976" y="320" width="16" height="300" fill="#475569"/>

    <!-- Wrought Iron Hospital Four-Poster Bed (Right Foreground) -->
    <rect x="860" y="440" width="380" height="18" fill="#1e293b"/>
    <!-- Clean White Linen Mattress & Pillows -->
    <rect x="880" y="420" width="340" height="80" rx="8" fill="#f1f5f9"/>
    <ellipse cx="940" cy="430" rx="36" ry="18" fill="#e2e8f0"/>
    <!-- Folded Blanket -->
    <rect x="990" y="430" width="220" height="70" rx="6" fill="#334155"/>
    <!-- Wrought Iron Bed Posts -->
    <rect x="860" y="240" width="10" height="320" fill="#0f172a"/>
    <rect x="1220" y="240" width="10" height="320" fill="#0f172a"/>
    <circle cx="865" cy="235" r="9" fill="#94a3b8"/>
    <circle cx="1225" cy="235" r="9" fill="#94a3b8"/>

    <!-- Empty Bed on Left Side -->
    <rect x="40" y="440" width="300" height="18" fill="#1e293b"/>
    <rect x="50" y="420" width="280" height="80" rx="8" fill="#cbd5e1" opacity="0.6"/>
    <rect x="40" y="260" width="10" height="300" fill="#0f172a"/>

    <!-- Bedside Nightstand & Small Dim Brass Potion Lamp -->
    <rect x="730" y="470" width="90" height="110" rx="4" fill="#291e17"/>
    <rect x="765" y="425" width="18" height="45" fill="#ca8a04"/>
    <circle cx="774" cy="420" r="32" fill="url(#lampGlow)"/>
    <circle cx="774" cy="420" r="4" fill="#ffffff"/>

    <!-- Calming Vignette -->
    <rect width="1280" height="720" fill="none" stroke="#080c14" stroke-width="40" opacity="0.5"/>
  </svg>`;
}


// -------------------------------------------------------------
// Character Sprites Generator (Transparent PNG/SVG Blobs)
// -------------------------------------------------------------

function getExpressionDetails(
  charKey: 'draco' | 'hermione' | 'ron',
  expression: string
): { eyebrowD: string; eyeSvg: string; mouthD: string; blush?: boolean; extras?: string } {
  switch (expression) {
    case 'happy':
      return {
        eyebrowD: 'M160,205 Q190,195 215,208 M265,208 Q290,195 320,205',
        eyeSvg: `
          <!-- Smiling Crescent Eyes -->
          <path d="M165,230 Q190,210 215,230" stroke="#222" stroke-width="5" fill="none" stroke-linecap="round"/>
          <path d="M265,230 Q290,210 315,230" stroke="#222" stroke-width="5" fill="none" stroke-linecap="round"/>
        `,
        mouthD: 'M210,290 Q240,325 270,290 Q240,305 210,290 Z',
        blush: true,
      };

    case 'sad':
      return {
        eyebrowD: 'M160,200 Q190,215 215,205 M265,205 Q290,215 320,200',
        eyeSvg: `
          <ellipse cx="190" cy="235" rx="16" ry="14" fill="#2d3142"/>
          <ellipse cx="290" cy="235" rx="16" ry="14" fill="#2d3142"/>
          <circle cx="186" cy="232" r="5" fill="#fff"/>
          <circle cx="286" cy="232" r="5" fill="#fff"/>
        `,
        mouthD: 'M220,310 Q240,295 260,310',
        blush: false,
      };

    case 'angry':
      return {
        eyebrowD: 'M160,205 Q195,225 220,215 M260,215 Q285,225 320,205',
        eyeSvg: `
          <ellipse cx="190" cy="235" rx="16" ry="11" fill="#111"/>
          <ellipse cx="290" cy="235" rx="16" ry="11" fill="#111"/>
          <circle cx="188" cy="233" r="4" fill="#fff"/>
          <circle cx="288" cy="233" r="4" fill="#fff"/>
        `,
        mouthD: 'M215,305 Q240,298 265,305',
        blush: false,
        extras: '<path d="M236,200 L240,216 M244,200 L242,216" stroke="#990000" stroke-width="2"/>',
      };

    case 'surprised':
      return {
        eyebrowD: 'M160,190 Q190,175 215,190 M265,190 Q290,175 320,190',
        eyeSvg: `
          <circle cx="190" cy="235" r="18" fill="#fff" stroke="#222" stroke-width="3"/>
          <circle cx="190" cy="235" r="9" fill="#1d3557"/>
          <circle cx="187" cy="231" r="3.5" fill="#fff"/>
          <circle cx="290" cy="235" r="18" fill="#fff" stroke="#222" stroke-width="3"/>
          <circle cx="290" cy="235" r="9" fill="#1d3557"/>
          <circle cx="287" cy="231" r="3.5" fill="#fff"/>
        `,
        mouthD: 'M230,305 A10,14 0 1,0 250,305 A10,14 0 1,0 230,305 Z',
        blush: false,
      };

    case 'uncertain':
      return {
        eyebrowD: 'M160,200 Q190,185 215,200 M265,212 Q290,218 320,215',
        eyeSvg: `
          <ellipse cx="190" cy="235" rx="16" ry="13" fill="#2d3142"/>
          <ellipse cx="290" cy="235" rx="16" ry="13" fill="#2d3142"/>
          <circle cx="194" cy="232" r="5" fill="#fff"/>
          <circle cx="294" cy="232" r="5" fill="#fff"/>
        `,
        mouthD: 'M220,305 Q235,300 255,308',
        blush: false,
        extras: '<circle cx="310" cy="205" r="6" fill="#a8dadc" opacity="0.8"/>', // sweatdrop
      };

    case 'affectionate':
      return {
        eyebrowD: 'M160,202 Q190,194 215,204 M265,204 Q290,194 320,202',
        eyeSvg: `
          <ellipse cx="190" cy="235" rx="17" ry="14" fill="#3a5a40"/>
          <ellipse cx="290" cy="235" rx="17" ry="14" fill="#3a5a40"/>
          <circle cx="186" cy="230" r="6" fill="#fff"/>
          <circle cx="286" cy="230" r="6" fill="#fff"/>
          <circle cx="194" cy="238" r="3" fill="#fff"/>
          <circle cx="294" cy="238" r="3" fill="#fff"/>
        `,
        mouthD: 'M225,298 Q240,314 255,298',
        blush: true,
      };

    case 'neutral':
    default:
      return {
        eyebrowD: 'M160,205 Q190,198 215,205 M265,205 Q290,198 320,205',
        eyeSvg: `
          <ellipse cx="190" cy="235" rx="16" ry="13" fill="#22222e"/>
          <ellipse cx="290" cy="235" rx="16" ry="13" fill="#22222e"/>
          <circle cx="186" cy="231" r="5" fill="#fff"/>
          <circle cx="286" cy="231" r="5" fill="#fff"/>
        `,
        mouthD: 'M225,302 Q240,305 255,302',
        blush: false,
      };
  }
}

function generateCharacterSpriteSvg(
  charKey: 'draco' | 'hermione' | 'ron',
  expression: string
): string {
  const expr = getExpressionDetails(charKey, expression);

  let skinTone = '#fbe9db';
  let blushTone = '#f4a69a';
  let hairSvg = '';
  let outfitSvg = '';

  if (charKey === 'draco') {
    skinTone = '#fbf0e8';
    blushTone = '#e8998d';

    // Platinum Blonde Hair (Sleek side-swept)
    hairSvg = `
      <!-- Back hair -->
      <path d="M130,220 C120,130 180,90 240,90 C300,90 360,130 350,220 Z" fill="#eee5c4"/>
      <!-- Front Bangs -->
      <path d="M140,160 Q210,130 240,170 Q280,120 340,150 Q310,190 290,175 Q250,200 210,170 Q170,190 140,160 Z" fill="#fff8dc"/>
      <path d="M140,160 Q170,200 160,240 Q150,200 140,160 Z" fill="#e8dcac"/>
      <path d="M340,150 Q320,200 330,240 Q340,190 340,150 Z" fill="#e8dcac"/>
    `;

    // Slytherin Silver & Emerald Robes
    outfitSvg = `
      <!-- Collar & White Shirt -->
      <polygon points="215,360 240,430 265,360" fill="#ffffff"/>
      <!-- Emerald Tie -->
      <polygon points="235,390 245,390 248,480 240,490 232,480" fill="#1b4d3e"/>
      <line x1="233" y1="410" x2="247" y2="415" stroke="#c0c0c0" stroke-width="2"/>
      <line x1="233" y1="440" x2="247" y2="445" stroke="#c0c0c0" stroke-width="2"/>
      <!-- Dark Fitted Vest & Cape -->
      <path d="M160,370 L215,360 L240,490 L160,510 Z" fill="#1a1c23"/>
      <path d="M320,370 L265,360 L240,490 L320,510 Z" fill="#20232c"/>
      <!-- Emerald Robe Shoulders -->
      <path d="M100,410 Q160,360 215,360 L190,680 L70,680 Q70,520 100,410 Z" fill="#0d2b22"/>
      <path d="M380,410 Q320,360 265,360 L290,680 L410,680 Q410,520 380,410 Z" fill="#0d2b22"/>
      <!-- Silver Trim -->
      <path d="M215,360 L190,680" stroke="#c4d4cc" stroke-width="4"/>
      <path d="M265,360 L290,680" stroke="#c4d4cc" stroke-width="4"/>
    `;
  } else if (charKey === 'hermione') {
    skinTone = '#fceade';
    blushTone = '#f59e91';

    // Voluminous Curly Chestnut Hair
    hairSvg = `
      <!-- Huge curly hair backdrop -->
      <path d="M100,240 Q80,120 170,80 Q240,60 310,80 Q400,120 380,240 Q420,360 370,480 Q320,520 290,460 Q240,540 190,460 Q160,520 110,480 Q60,360 100,240 Z" fill="#58311a"/>
      <path d="M120,240 Q100,140 180,100 Q240,85 300,100 Q380,140 360,240 Q390,340 350,440 Q300,470 280,420 Q240,480 200,420 Q180,470 130,440 Q90,340 120,240 Z" fill="#724124"/>
      <!-- Soft front curly fringe -->
      <path d="M150,170 Q200,140 240,165 Q280,140 330,170 Q280,185 240,175 Q200,185 150,170 Z" fill="#8c532b"/>
      <path d="M140,170 Q155,230 165,270 Q145,220 140,170 Z" fill="#8c532b"/>
      <path d="M340,170 Q325,230 315,270 Q335,220 340,170 Z" fill="#8c532b"/>
    `;

    // Gryffindor Scarlet & Gold Uniform
    outfitSvg = `
      <!-- Collar & White Blouse -->
      <polygon points="215,360 240,430 265,360" fill="#ffffff"/>
      <!-- Gryffindor Scarlet & Gold Tie -->
      <polygon points="235,390 245,390 248,470 240,480 232,470" fill="#740001"/>
      <line x1="233" y1="410" x2="247" y2="415" stroke="#eeba30" stroke-width="3"/>
      <line x1="233" y1="435" x2="247" y2="440" stroke="#eeba30" stroke-width="3"/>
      <!-- Grey V-Neck Jumper -->
      <path d="M170,370 L215,360 L240,450 L265,360 L310,370 L300,520 L180,520 Z" fill="#3a3d40"/>
      <!-- Gryffindor Robe Shoulders -->
      <path d="M100,420 Q160,370 200,370 L170,680 L80,680 Q80,520 100,420 Z" fill="#18191c"/>
      <path d="M380,420 Q320,370 280,370 L310,680 L400,680 Q400,520 380,420 Z" fill="#18191c"/>
      <!-- Scarlet Robe Lining -->
      <path d="M200,370 L170,680" stroke="#740001" stroke-width="5"/>
      <path d="M280,370 L310,680" stroke="#740001" stroke-width="5"/>
    `;
  } else {
    // Ron Weasley
    skinTone = '#fce5d4';
    blushTone = '#f28e7e';

    // Bright Fiery Orange Hair & Freckles
    hairSvg = `
      <path d="M120,200 C100,120 170,70 240,70 C310,70 380,120 360,200 Z" fill="#b8420f"/>
      <!-- Shaggy tousled mop -->
      <path d="M130,160 Q180,110 240,150 Q290,110 350,155 Q320,185 290,170 Q240,200 190,170 Q160,190 130,160 Z" fill="#d95d1e"/>
      <path d="M125,180 L140,230 L155,190 Z" fill="#e87431"/>
      <path d="M355,180 L340,230 L325,190 Z" fill="#e87431"/>
    `;

    // Ron's Casual knitted maroon sweater
    outfitSvg = `
      <!-- Knitted Maroon Sweater -->
      <path d="M170,360 Q240,375 310,360 L320,680 L160,680 Z" fill="#581825"/>
      <!-- Wool texture lines -->
      <path d="M190,370 L190,680 M240,375 L240,680 M290,370 L290,680" stroke="#42121b" stroke-width="2" opacity="0.6"/>
      <!-- Sleeves -->
      <path d="M90,430 Q160,370 190,370 L160,680 L70,680 Q70,530 90,430 Z" fill="#4d1520"/>
      <path d="M390,430 Q320,370 290,370 L320,680 L410,680 Q410,530 390,430 Z" fill="#4d1520"/>
      <!-- Big Golden Initial 'R' on sweater -->
      <text x="240" y="475" font-family="'Cinzel', serif" font-weight="bold" font-size="52" fill="#d4a34b" text-anchor="middle">R</text>
    `;
  }

  const freckles = charKey === 'ron' ? `
    <!-- Ron's trademark nose & cheek freckles -->
    <g fill="#b85834" opacity="0.6">
      <circle cx="215" cy="265" r="1.5"/><circle cx="225" cy="268" r="1.2"/><circle cx="235" cy="264" r="1.8"/>
      <circle cx="245" cy="266" r="1.4"/><circle cx="255" cy="263" r="1.6"/><circle cx="265" cy="267" r="1.3"/>
      <circle cx="185" cy="255" r="1.5"/><circle cx="195" cy="258" r="1.2"/><circle cx="285" cy="255" r="1.5"/>
    </g>
  ` : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 680" width="480" height="680">
    <defs>
      <radialGradient id="blushGlow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="${blushTone}" stop-opacity="0.6"/>
        <stop offset="100%" stop-color="${blushTone}" stop-opacity="0"/>
      </radialGradient>
    </defs>

    <!-- Hair Backing -->
    ${hairSvg}

    <!-- Neck -->
    <path d="M210,310 L210,380 L270,380 L270,310 Z" fill="${skinTone}"/>
    <path d="M210,310 Q240,335 270,310 Z" fill="#000000" opacity="0.08"/>

    <!-- Head / Face Shape -->
    <path d="M150,210 Q140,290 240,340 Q340,290 330,210 Q320,130 240,130 Q160,130 150,210 Z" fill="${skinTone}"/>

    <!-- Ears -->
    <ellipse cx="146" cy="240" rx="10" ry="18" fill="${skinTone}"/>
    <ellipse cx="334" cy="240" rx="10" ry="18" fill="${skinTone}"/>

    <!-- Blush (if active or affectionate) -->
    ${expr.blush ? `
      <ellipse cx="185" cy="265" rx="22" ry="12" fill="url(#blushGlow)"/>
      <ellipse cx="295" cy="265" rx="22" ry="12" fill="url(#blushGlow)"/>
    ` : ''}

    ${freckles}

    <!-- Nose -->
    <path d="M236,255 Q240,272 244,272" stroke="#5a3d28" stroke-width="2.5" fill="none" stroke-linecap="round"/>

    <!-- Eyebrows -->
    <path d="${expr.eyebrowD}" stroke="#3d2616" stroke-width="4.5" fill="none" stroke-linecap="round"/>

    <!-- Eyes -->
    ${expr.eyeSvg}

    <!-- Mouth -->
    <path d="${expr.mouthD}" stroke="#5a2720" stroke-width="3" fill="#8c3b31" stroke-linecap="round"/>

    <!-- Extra Expression Details (sweatdrop, forehead vein, etc.) -->
    ${expr.extras || ''}

    <!-- Outfit Body -->
    ${outfitSvg}
  </svg>`;
}

// -------------------------------------------------------------
// Seeder Initialization
// -------------------------------------------------------------

export async function checkAndSeedStarterPack(): Promise<boolean> {
  try {
    const alreadySeeded = await assetRepository.getSetting<boolean>('starter_pack_seeded_v1');
    if (alreadySeeded) {
      return false; // Starter pack already seeded; never resurrect deleted assets
    }

    const [existingBgs, existingChars, existingBooks, existingStories] = await Promise.all([
      assetRepository.getBackgrounds(),
      assetRepository.getCharacters(),
      assetRepository.getBooks(),
      assetRepository.getImportedStories(),
    ]);

    if (
      (existingBgs.length > 0 && existingChars.length > 0) ||
      existingBooks.length > 0 ||
      existingStories.length > 0
    ) {
      await assetRepository.saveSetting('starter_pack_seeded_v1', true);
      return false; // Already populated
    }

    await forceSeedStarterPack();
    await assetRepository.saveSetting('starter_pack_seeded_v1', true);
    return true;
  } catch (err) {
    console.error('Failed to seed starter visual novel pack:', err);
    return false;
  }
}

export async function forceSeedStarterPack(): Promise<void> {
  // 1. Seed Backgrounds
  const backgroundsData = [
    {
      id: 'great_hall',
      name: 'The Great Hall (Enchanted Dusk)',
      svg: generateGreatHallSvg(),
      description: 'Grand dining hall with floating candles, gothic stone pillars, and starry ceiling.',
      tags: ['hall', 'night', 'feast', 'hogwarts'],
      scaleMode: 'cover' as const,
      focalPoint: { x: 50, y: 50 },
      zoom: 1.0,
    },
    {
      id: 'bedroom_night',
      name: 'Dormitory Bedroom (Midnight)',
      svg: generateBedroomNightSvg(),
      description: 'Moody four-poster bed chamber warmed by crackling fireplace and moonlight.',
      tags: ['bedroom', 'night', 'private', 'interior'],
      scaleMode: 'cover' as const,
      focalPoint: { x: 50, y: 50 },
      zoom: 1.0,
    },
    {
      id: 'potions_dungeon',
      name: 'Potions Dungeon (Bubbling Mist)',
      svg: generatePotionsDungeonSvg(),
      description: 'Subterranean stone apothecary with glowing cauldrons and ingredient phials.',
      tags: ['dungeon', 'potions', 'green', 'laboratory'],
      scaleMode: 'cover' as const,
      focalPoint: { x: 50, y: 50 },
      zoom: 1.0,
    },
    {
      id: 'forbidden_forest',
      name: 'Forbidden Forest (Silver Moonlight)',
      svg: generateForbiddenForestSvg(),
      description: 'Misty enchanted wilderness under a giant full moon with glowing spores.',
      tags: ['forest', 'exterior', 'night', 'nature'],
      scaleMode: 'cover' as const,
      focalPoint: { x: 50, y: 50 },
      zoom: 1.0,
    },
    {
      id: 'hospital_wing',
      name: 'Hogwarts Hospital Wing (Night)',
      svg: generateHospitalWingSvg(),
      description: 'Quiet infirmary ward bathed in pale moonlight with wrought-iron beds and potion cabinets.',
      tags: ['hospital', 'interior', 'night', 'infirmary', 'hogwarts'],
      scaleMode: 'cover' as const,
      focalPoint: { x: 50, y: 50 },
      zoom: 1.0,
    },
  ];

  for (const bg of backgroundsData) {
    const blob = createSvgBlob(bg.svg);
    const blobId = `bg_${bg.id}_seed`;
    const asset: BackgroundAsset = {
      id: bg.id,
      name: bg.name,
      blobId,
      description: bg.description,
      tags: bg.tags,
      scaleMode: bg.scaleMode,
      focalPoint: bg.focalPoint,
      zoom: bg.zoom,
      mimeType: 'image/svg+xml',
      fileSize: blob.size,
      width: 1280,
      height: 720,
      updatedAt: Date.now(),
    };
    await assetRepository.saveBackground(asset, blob);
  }

  // 2. Seed Characters & Multi-Expression Sprites
  const charactersDef = [
    {
      id: 'draco',
      name: 'Draco Malfoy',
      description: 'Aristocratic wizard heir with sharp silver eyes and a guarded disposition.',
      tags: ['slytherin', 'wizard', 'student'],
      defaultPosition: 'right' as const,
      defaultScale: 1.0,
      expressions: [
        'neutral',
        'happy',
        'sad',
        'angry',
        'surprised',
        'uncertain',
        'affectionate',
      ],
    },
    {
      id: 'hermione',
      name: 'Hermione Granger',
      description: 'Brilliant witch with encyclopedic knowledge and quick emotional perceptiveness.',
      tags: ['gryffindor', 'witch', 'prefect'],
      defaultPosition: 'left' as const,
      defaultScale: 1.0,
      expressions: [
        'neutral',
        'happy',
        'sad',
        'angry',
        'surprised',
        'uncertain',
        'affectionate',
      ],
    },
    {
      id: 'ron',
      name: 'Ron Weasley',
      description: 'Loyal and outspoken wizard, quick with a joke and expressive to a fault.',
      tags: ['gryffindor', 'wizard', 'keeper'],
      defaultPosition: 'center' as const,
      defaultScale: 1.0,
      expressions: [
        'neutral',
        'happy',
        'sad',
        'angry',
        'surprised',
        'uncertain',
        'affectionate',
      ],
    },
  ];

  for (const charDef of charactersDef) {
    const expressionsMap: Record<string, any> = {};

    for (const exprSlug of charDef.expressions) {
      const svg = generateCharacterSpriteSvg(charDef.id as any, exprSlug);
      const blob = createSvgBlob(svg);
      const blobId = `char_${charDef.id}_${exprSlug}_seed`;
      await assetRepository.saveBlob(blobId, blob);

      expressionsMap[exprSlug] = {
        expression: exprSlug,
        blobId,
        label: exprSlug.charAt(0).toUpperCase() + exprSlug.slice(1),
        mimeType: 'image/svg+xml',
        updatedAt: Date.now(),
      };
    }

    const charAsset: CharacterAsset = {
      id: charDef.id,
      name: charDef.name,
      description: charDef.description,
      tags: charDef.tags,
      defaultScale: charDef.defaultScale,
      defaultPosition: charDef.defaultPosition,
      defaultExpression: 'neutral',
      expressions: expressionsMap,
      updatedAt: Date.now(),
    };

    await assetRepository.saveCharacter(charAsset);
  }

  // 3. Seed Starter Scenes
  const starterScenes: SceneConfig[] = [
    {
      id: 'scene_confrontation_night',
      name: 'Midnight Confrontation in Slytherin Dorms',
      backgroundId: 'bedroom_night',
      characters: [
        {
          characterId: 'draco',
          expression: 'uncertain',
          position: 'right',
          scale: 1.05,
          yOffset: 0,
          isSpeaking: true,
        },
        {
          characterId: 'hermione',
          expression: 'surprised',
          position: 'left',
          scale: 1.0,
          yOffset: 0,
          isSpeaking: false,
        },
      ],
      lighting: 'night',
      dialogue: {
        speaker: 'Draco',
        text: 'What are you doing here at this hour, Granger? If Filch catches you in the dungeons...',
        narration: 'Rain lashes against the stained glass. The green hearth flickers, casting long shadows across his pale features.',
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
    {
      id: 'scene_great_hall_feast',
      name: 'Great Hall Dinner Gathering',
      backgroundId: 'great_hall',
      characters: [
        {
          characterId: 'ron',
          expression: 'happy',
          position: 'center',
          scale: 1.0,
          yOffset: 0,
          isSpeaking: true,
        },
        {
          characterId: 'hermione',
          expression: 'neutral',
          position: 'left',
          scale: 0.95,
          yOffset: 0,
          isSpeaking: false,
        },
      ],
      lighting: 'day',
      dialogue: {
        speaker: 'Ron',
        text: 'Look at the feast! Treacle tart, roast beef... even the floating candles smell like cinnamon tonight!',
        narration: 'Hundreds of students chatter beneath the enchanted evening sky.',
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
  ];

  for (const scene of starterScenes) {
    await assetRepository.saveScene(scene);
  }
}

/**
 * Ensures the Hospital Wing background exists in storage even if an older database version was initialized.
 */
export async function ensureHospitalWingBackgroundExists(): Promise<void> {
  try {
    const existing = await assetRepository.getBackground('hospital_wing');
    if (!existing) {
      const svg = generateHospitalWingSvg();
      const blob = createSvgBlob(svg);
      const blobId = 'bg_hospital_wing_seed';
      const asset: BackgroundAsset = {
        id: 'hospital_wing',
        name: 'Hogwarts Hospital Wing (Night)',
        blobId,
        description: 'Quiet infirmary ward bathed in pale moonlight with wrought-iron beds and potion cabinets.',
        tags: ['hospital', 'interior', 'night', 'infirmary', 'hogwarts'],
        scaleMode: 'cover',
        focalPoint: { x: 50, y: 50 },
        zoom: 1.0,
        mimeType: 'image/svg+xml',
        fileSize: blob.size,
        width: 1280,
        height: 720,
        updatedAt: Date.now(),
      };
      await assetRepository.saveBackground(asset, blob);
    }
  } catch (err) {
    console.warn('Could not ensure hospital_wing background:', err);
  }
}

/**
 * Creates a pristine demo story matching the user's exact Hospital Wing scenario.
 * Verifies clean rendering with zero JSON, zero metadata, and real line breaks.
 */
export function createDemoDeepSeekStoryRecord(): ImportedStoryRecord {
  const storyBibleText = `# STORY BIBLE: HOGWARTS CHRONICLES (AUTHORITATIVE CANON)
## CONTINUITY RULES
- The Hospital Wing is patrolled by Madam Pomfrey until midnight.
- Draco Malfoy is secretly recovering from a cursed artifact accident, hiding the truth from his family.
- The player character is a trusted confidant who stayed by his side despite curfew warnings.
- The Slytherin common room must remain unaware of his injury.

## CHARACTER PROFILES
### Draco Malfoy
- Personality: Guarded, cynical, defensive, yet quiet and vulnerable when alone in the dark.
- Facts: Recovering in the corner bed of the Hospital Wing; wand hidden under his pillow; refuses to return to the Slytherin common room until the dark marks fade.`;

  return {
    id: `story_demo_hospital_wing_${Date.now()}`,
    title: 'Draco Malfoy in the Hospital Wing (DeepSeek RP)',
    createdAt: Date.now(),
    updatedAt: Date.now(),

    transcriptFileName: 'deepseek_draco_hospital_wing.json',
    originalTranscriptJson: JSON.stringify({
      messages: [
        {
          message_id: 3273,
          role: 'user',
          content: 'You stay silent, pulling up a wooden chair beside his hospital bed instead of arguing.',
        },
        {
          message_id: 3274,
          role: 'assistant',
          content: [
            {
              id: 2,
              type: 'THINK',
              content: 'The user decided to remain quiet. I should show Draco relaxing slightly in the Hospital Wing.',
            },
            {
              id: 3,
              type: 'RESPONSE',
              content:
                'You say nothing.\n\nYou just sit with him.\n\nThe quiet of the Hospital Wing wraps around the two of you as the pale moonlight filters through the high gothic arches.\n\nWhat do you do?\n1. Reach out and place a hand gently over his\n2. Break the silence and ask what really happened\n3. Stand up to check if Madam Pomfrey is patrolling the corridor',
              elapsed_secs: 12,
              references: [],
              stage_id: 'stage_hosp_01',
              has_pending_fragment: false,
              auto_continue: false,
            },
          ],
        },
      ],
    }),
    parsedMessages: [
      {
        id: 'msg_demo_1',
        role: 'user',
        speaker: 'Player',
        content: 'You stay silent, pulling up a wooden chair beside his hospital bed instead of arguing.',
        timestamp: Date.now() - 60000,
      },
      {
        id: 'msg_demo_2',
        role: 'assistant',
        speaker: 'Narrator',
        content:
          'You say nothing.\n\nYou just sit with him.\n\nThe quiet of the Hospital Wing wraps around the two of you as the pale moonlight filters through the high gothic arches.',
        timestamp: Date.now(),
      },
    ],

    hasStoryBible: true,
    storyBibleFileName: 'Story_Bible_Hogwarts.txt',
    originalStoryBibleText: storyBibleText,
    editedStoryBibleText: storyBibleText,

    editableSummary:
      'The player remained in the Hospital Wing past curfew to sit vigil beside Draco Malfoy while he recovers from a dark magic accident.',
    extractedContinuityRules: [
      'The Hospital Wing is patrolled by Madam Pomfrey until midnight.',
      'Draco Malfoy is secretly recovering from a cursed artifact accident, hiding the truth from his family.',
      'The player character is a trusted confidant who stayed by his side despite curfew warnings.',
    ],
    extractedCharacterProfiles: [
      {
        name: 'Draco Malfoy',
        personality: 'Guarded, cynical, defensive, yet quiet and vulnerable when alone in the dark.',
        facts: [
          'Recovering in the corner bed of the Hospital Wing',
          'Wand hidden under his pillow',
          'Refuses to return to the Slytherin common room until the dark marks fade',
        ],
      },
    ],
    detectedCharacters: ['Draco Malfoy'],
    potentialConflicts: [],

    continuationPoint: {
      lastSpeaker: 'Narrator',
      lastDialogue:
        'You say nothing.\n\nYou just sit with him.\n\nThe quiet of the Hospital Wing wraps around the two of you as the pale moonlight filters through the high gothic arches.',
      narration: 'Pale silver moonlight stretches long shadows across the empty infirmary beds.',
      backgroundId: 'hospital_wing',
      characters: [
        {
          characterId: 'draco',
          expression: 'uncertain',
          position: 'right',
          isSpeaking: false,
        },
      ],
      choices: [
        {
          id: 'c1',
          text: 'Reach out and place a hand gently over his',
          promptHint: 'Reach out gently to Draco',
        },
        {
          id: 'c2',
          text: 'Break the silence and ask what really happened',
          promptHint: 'Ask him what caused the curse injury',
        },
        {
          id: 'c3',
          text: 'Stand up to check if Madam Pomfrey is patrolling the corridor',
          promptHint: 'Check the infirmary door cautiously',
        },
      ],
    },
  };
}

