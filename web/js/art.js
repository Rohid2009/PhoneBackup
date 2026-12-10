/* Klubnika_ZF — illustrations (decorative SVG; product photos always come from the admin) */
const ART = (() => {
  let n = 0;
  const id = (p) => p + (++n);

  /* realistic chocolate-dipped strawberry. kind: dark | milk | white | plain */
  function berry(kind = 'dark', size = 120, tilt = 0) {
    const g = id('b'), c = id('c'), l = id('l'), s = id('s'), h = id('h'), d = id('d');
    const choc = {
      dark: ['#6A3522', '#3A1B10', '#24100A'],
      milk: ['#9A6038', '#6E3F22', '#4E2A16'],
      white: ['#FFF7EA', '#F1DFC4', '#D9BE98'],
      plain: null
    }[kind];
    const seeds = [];
    const rows = [[150, [62, 84, 106, 128, 148]], [170, [70, 92, 114, 136]], [190, [80, 100, 120]], [208, [92, 110]]];
    if (!choc) rows.unshift([108, [56, 78, 100, 122, 144]], [128, [50, 72, 96, 120, 144]]);
    rows.forEach(([y, xs]) => xs.forEach((x, i) => {
      const r = (i % 2 ? 1 : -1) * 12;
      seeds.push(`<g transform="translate(${x} ${y}) rotate(${r})"><ellipse rx="4.2" ry="5.6" fill="#8E1424" opacity=".55"/><ellipse rx="2.3" ry="3.6" fill="url(#${s})"/><ellipse cx="-.6" cy="-1.2" rx=".7" ry="1.1" fill="#fff" opacity=".8"/></g>`);
    }));
    const drizzle = kind === 'white'
      ? '<path d="M48 70 Q70 58 90 74 T132 66 T160 80" stroke="#5A2E1A" stroke-width="3.2" fill="none" stroke-linecap="round" opacity=".85"/><path d="M42 92 Q66 80 92 96 T138 88 T164 100" stroke="#5A2E1A" stroke-width="3" fill="none" stroke-linecap="round" opacity=".8"/>'
      : kind === 'dark'
        ? '<path d="M46 74 Q66 60 88 78 T130 70 T162 84" stroke="#FFF4E6" stroke-width="3" fill="none" stroke-linecap="round" opacity=".9"/><path d="M40 98 Q64 84 90 100 T136 92 T166 104" stroke="#FFF4E6" stroke-width="2.6" fill="none" stroke-linecap="round" opacity=".75"/>'
        : '<path d="M44 86 Q70 72 96 90 T150 84" stroke="#3A1B10" stroke-width="3" fill="none" stroke-linecap="round" opacity=".55"/>';
    const chocLayer = choc ? `
      <path d="M30 118 C26 80 52 46 100 46 C148 46 174 80 170 118 C162 124 156 116 150 122 C146 138 140 150 134 136 C130 124 120 128 112 130 C104 133 100 156 92 140 C86 128 76 124 66 128 C58 132 54 146 46 134 C42 126 36 120 30 118Z" fill="url(#${c})"/>
      <path d="M58 60 C46 72 40 92 44 110" stroke="#fff" stroke-opacity="${kind === 'white' ? .9 : .38}" stroke-width="8" fill="none" stroke-linecap="round"/>
      <ellipse cx="128" cy="66" rx="16" ry="6" fill="#fff" opacity="${kind === 'white' ? .6 : .18}" transform="rotate(18 128 66)"/>
      ${drizzle}` : '';
    return `<svg class="art-berry" width="${size}" height="${Math.round(size * 1.2)}" viewBox="0 0 200 240" aria-hidden="true" style="transform:rotate(${tilt}deg)">
      <defs>
        <radialGradient id="${g}" cx="38%" cy="40%" r="70%"><stop offset="0" stop-color="#FF7A7F"/><stop offset=".45" stop-color="#E63946"/><stop offset="1" stop-color="#8E1424"/></radialGradient>
        <linearGradient id="${c}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${choc ? choc[0] : '#000'}"/><stop offset=".6" stop-color="${choc ? choc[1] : '#000'}"/><stop offset="1" stop-color="${choc ? choc[2] : '#000'}"/></linearGradient>
        <linearGradient id="${l}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8CCB5E"/><stop offset=".5" stop-color="#4D873F"/><stop offset="1" stop-color="#2A5A24"/></linearGradient>
        <radialGradient id="${s}" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#FFF1B0"/><stop offset="1" stop-color="#D9A93A"/></radialGradient>
        <radialGradient id="${h}" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#3A1B10" stop-opacity=".35"/><stop offset="1" stop-color="#3A1B10" stop-opacity="0"/></radialGradient>
        <radialGradient id="${d}" cx="30%" cy="30%" r="60%"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
      </defs>
      <ellipse cx="100" cy="230" rx="62" ry="9" fill="url(#${h})"/>
      <path d="M100 46 C42 46 18 92 30 142 C42 192 80 224 100 228 C120 224 158 192 170 142 C182 92 158 46 100 46Z" fill="url(#${g})"/>
      <ellipse cx="72" cy="${choc ? 168 : 104}" rx="14" ry="26" fill="url(#${d})" transform="rotate(-18 72 ${choc ? 168 : 104})"/>
      ${seeds.join('')}
      ${chocLayer}
      <path d="M100 48 C92 34 70 28 54 34 C68 38 80 44 88 52 C74 50 58 56 50 66 C66 62 82 60 96 58 C96 66 102 70 104 70 C106 64 106 60 104 56 C118 60 134 62 150 66 C142 54 124 48 112 50 C122 42 136 36 148 34 C132 28 110 32 100 48Z" fill="url(#${l})"/>
      <path d="M100 52 C98 38 100 22 110 10" stroke="#3F7A32" stroke-width="5" fill="none" stroke-linecap="round"/>
    </svg>`;
  }

  /* gift box with berries */
  function giftBox(size = 160) {
    const a = id('ga'), b = id('gb'), r = id('gr');
    return `<svg width="${size}" height="${size}" viewBox="0 0 220 220" aria-hidden="true">
      <defs><linearGradient id="${a}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5A2C1A"/><stop offset="1" stop-color="#2E140B"/></linearGradient>
      <linearGradient id="${b}" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#3A1B10"/><stop offset=".5" stop-color="#6A3522"/><stop offset="1" stop-color="#3A1B10"/></linearGradient>
      <linearGradient id="${r}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF6B74"/><stop offset="1" stop-color="#B71F30"/></linearGradient></defs>
      <ellipse cx="110" cy="204" rx="86" ry="10" fill="#3A1B10" opacity=".18"/>
      <path d="M30 96 L190 96 L180 198 L40 198Z" fill="url(#${a})"/>
      <path d="M30 96 L190 96 L186 112 L34 112Z" fill="#000" opacity=".18"/>
      <g transform="translate(40 30) scale(.42)">${berry('dark', 100, -12).replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g>
      <g transform="translate(86 20) scale(.44)">${berry('white', 100, 4).replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g>
      <g transform="translate(132 32) scale(.42)">${berry('milk', 100, 14).replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g>
      <rect x="22" y="88" width="176" height="18" rx="4" fill="url(#${b})"/>
      <rect x="100" y="106" width="20" height="92" fill="url(#${r})"/>
      <path d="M110 92 C86 70 70 74 74 86 C78 98 100 96 110 92 C120 96 142 98 146 86 C150 74 134 70 110 92Z" fill="url(#${r})"/>
      <circle cx="110" cy="92" r="7" fill="#C42536"/>
      <path d="M44 124 L176 124" stroke="#FFD9A0" stroke-opacity=".25" stroke-width="2"/>
    </svg>`;
  }

  /* heart-shaped box */
  function heartBox(size = 160) {
    const a = id('ha'), b = id('hb');
    return `<svg width="${size}" height="${size}" viewBox="0 0 220 220" aria-hidden="true">
      <defs><radialGradient id="${a}" cx="40%" cy="30%" r="80%"><stop offset="0" stop-color="#FF8A93"/><stop offset=".55" stop-color="#E63946"/><stop offset="1" stop-color="#8E1424"/></radialGradient>
      <radialGradient id="${b}" cx="50%" cy="40%" r="70%"><stop offset="0" stop-color="#6A3522"/><stop offset="1" stop-color="#2E140B"/></radialGradient></defs>
      <ellipse cx="110" cy="204" rx="80" ry="9" fill="#3A1B10" opacity=".18"/>
      <path d="M110 198 C60 160 22 132 22 88 C22 58 46 38 72 38 C90 38 104 48 110 62 C116 48 130 38 148 38 C174 38 198 58 198 88 C198 132 160 160 110 198Z" fill="url(#${a})"/>
      <path d="M110 180 C68 148 40 126 40 90 C40 68 58 54 76 54 C92 54 104 64 110 78 C116 64 128 54 144 54 C162 54 180 68 180 90 C180 126 152 148 110 180Z" fill="url(#${b})"/>
      <g transform="translate(52 66) scale(.36)">${berry('dark', 100, -18).replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g>
      <g transform="translate(90 84) scale(.38)">${berry('white', 100, 0).replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g>
      <g transform="translate(126 66) scale(.36)">${berry('milk', 100, 18).replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g>
      <path d="M58 60 C48 68 42 80 42 92" stroke="#fff" stroke-opacity=".5" stroke-width="6" fill="none" stroke-linecap="round"/>
    </svg>`;
  }

  /* small category icons (stroke, currentColor) */
  const icons = {
    'chocolate-strawberry': '<path d="M12 6c-4 0-6.5 3-6 7 .6 4 3.6 7 6 7.4 2.4-.4 5.4-3.4 6-7.4.5-4-2-7-6-7Z"/><path d="M6.2 11c1.8.8 3.6-.4 5.8.4 2.2-.8 4 .4 5.8-.4"/><path d="M12 6c-1-2-3-2.6-4.4-2M12 6c1-2 3-2.6 4.4-2M12 6V3"/>',
    'gift-boxes': '<rect x="4" y="10" width="16" height="10" rx="1.5"/><path d="M3 7h18v3H3zM12 7v13M12 7C10 4 7 4 7 6s3 1 5 1c2 0 5 1 5-1s-3-2-5 1"/>',
    romantic: '<path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10Z"/>',
    birthday: '<path d="M4 20h16M5 20v-7h14v7M5 16c2 1.5 4 1.5 7 0s5-1.5 7 0M12 13V9M12 9c-1-1-1-2.4 0-4 1 1.6 1 3 0 4Z"/>',
    special: '<path d="m12 3 2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.4 6.8 19.2l1-5.9L3.5 9.2l5.9-.8Z"/>',
    seasonal: '<path d="M5 19c8 0 14-6 14-14-8 0-14 6-14 14Zm0 0 7-7"/>'
  };
  const catIcon = (slug, sz = 22) => `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[slug] || icons.special}</svg>`;

  /* product placeholder until the admin uploads a real photo */
  function placeholder(p, catSlug) {
    const k = ['dark', 'milk', 'white'][(String(p?.id || '').split('').reduce((a, c) => a + c.charCodeAt(0), 0)) % 3];
    const pic = catSlug === 'gift-boxes' || catSlug === 'birthday' ? giftBox(150) : catSlug === 'romantic' ? heartBox(150) : berry(k, 110, -6);
    return `<div class="ph-art">${pic}</div>`;
  }

  /* hero scene for the home banner */
  function hero() {
    return `<div class="hero-art" aria-hidden="true">
      <span class="bokeh b1"></span><span class="bokeh b2"></span><span class="bokeh b3"></span>
      <div class="hb hb1">${berry('white', 92, -16)}</div>
      <div class="hb hb2">${berry('dark', 124, 6)}</div>
      <div class="hb hb3">${berry('milk', 84, 22)}</div>
      <svg class="spark s1" width="16" height="16" viewBox="0 0 24 24"><path d="M12 0c1 7 5 11 12 12-7 1-11 5-12 12-1-7-5-11-12-12 7-1 11-5 12-12Z" fill="#FFD9A0"/></svg>
      <svg class="spark s2" width="11" height="11" viewBox="0 0 24 24"><path d="M12 0c1 7 5 11 12 12-7 1-11 5-12 12-1-7-5-11-12-12 7-1 11-5 12-12Z" fill="#fff"/></svg>
    </div>`;
  }

  return { berry, giftBox, heartBox, catIcon, placeholder, hero };
})();
