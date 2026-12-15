window.Art = (() => {
  const paths = {
    minus: 'M5 12h14',
    plus: 'M5 12h14M12 5v14',
    refresh: 'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
    back: 'M20 12H4m7-7-7 7 7 7',
    next: 'M4 12h16m-7-7 7 7-7 7',
    chevron: 'M9 5l7 7-7 7',
    down: 'M5 9l7 7 7-7',
    check: 'M4 12l5 5L20 6',
    search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
    clear: 'M6 6l12 12M18 6 6 18',
    mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
    map: 'M3 5l6-2 6 3 6-2v15l-6 2-6-3-6 2zM9 3v15m6-12v15',
    scan: 'M3 8V4h4m10 0h4v4M3 16v4h4m10 0h4v-4M6 16l6-8 6 8M9 12h6',
    chat: 'M21 11a9 8 0 0 1-9 8H8l-5 2 1.4-5.5A9 8 0 1 1 21 11ZM8 10h8m-8 4h5',
    profile: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 7 0 0 1 16 0',
    locate: 'M12 2v4m0 12v4M2 12h4m12 0h4M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0M12 11v2',
    layers: 'M2 8l10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5',
    fit: 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6M9 12h6m-3-3v6',
    nav: 'M3 10 21 3l-7 18-3-8z',
    sound: 'M4 9h3l5-5v16l-5-5H4zM16 8q4 4 0 8m3-11q7 7 0 14',
    mic: 'M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0m-7 7v3',
    send: 'M12 20V4M5 11l7-7 7 7',
    sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
    sprout: 'M12 21v-6C4 15 3 9 3 7c7 0 9 4 9 8 0-8 4-11 10-12 0 7-4 11-10 12Z',
    drop: 'M12 2C10 6 5 11 5 15a7 7 0 0 0 14 0C19 11 14 6 12 2ZM9 15q0 2 2 3',
    pin: 'M20 10q0 5-8 12-8-7-8-12a8 8 0 0 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2q-9 10 0 20 9-10 0-20Z',
    warn: 'M12 5v9m0 4v1',
    watch: 'M4 10h16M4 14h16'
  };
  function icon(name) {
    return `<svg class="icon ${name}" viewBox="0 0 24 24" aria-hidden="true" fill="none"
      stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
  }
  const mark = `<svg class="mark" viewBox="0 0 56 54" fill="currentColor" aria-hidden="true">
    <path d="M28 0Q17 11 28 25Q39 11 28 0M7 5Q8 19 24 24Q20 9 7 5M49 5Q48 19 32 24Q36 9 49 5M0 22Q9 33 23 28Q13 19 0 22M56 22Q47 33 33 28Q43 19 56 22"/>
    <path d="M25.5 27h5l1 9Q42 32 52 34l-3 6q-20-2-34 9l-5-4q6-5 15-8zM5 40l-2-6q9-1 17 2-7 1-11 5zM21 52q11-10 26-9-9 12-26 9"/>
  </svg>`;
  const google = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#4285F4" d="M22.6 12.2c0-.7-.1-1.4-.2-2.1H12v4h6a5.1 5.1 0 0 1-2.2 3.3v2.7h3.5c2.1-1.9 3.3-4.6 3.3-7.9z"/>
    <path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.9l-3.5-2.7c-1 .7-2.2 1.1-3.8 1.1-2.9 0-5.4-2-6.3-4.6H2.1v2.8A11 11 0 0 0 12 23z"/>
    <path fill="#FBBC05" d="M5.7 13.9a6.7 6.7 0 0 1 0-3.8V7.3H2.1a11 11 0 0 0 0 9.4z"/>
    <path fill="#EA4335" d="M12 5.5c1.7 0 3.1.6 4.2 1.6l3.1-3.1A10.6 10.6 0 0 0 12 1a11 11 0 0 0-9.9 6.3l3.6 2.8A6.6 6.6 0 0 1 12 5.5z"/>
  </svg>`;

  function palm(x,y,s) {
    return `<g transform="translate(${x} ${y}) scale(${s})">
      <path fill="#46361e" d="M-5 3Q4 64-15 112H4Q13 58 4 3Z"/>
      <path fill="#866435" d="M-5 3Q4 64-15 112H-8Q9 50 0 3Z"/>
      <g class="fronds">
        ${[-1,1].map(side => `<g transform="scale(${side} 1)">
          <path fill="#607934" d="M0 6Q-4-42-48-42L-36-35-29-34-31-32-21-25-18-25-19-22Z"/>
          <path fill="#344d21" d="M0 4Q-38-41-76 0L-60-5-55-10-56-6-47-7-40-12-43-7-32-7-27-10-28-6Z"/>
          <path fill="#172d18" d="M1 3Q-48-11-61 40L-49 28-47 19-46 25-39 21-35 12-35 18-25 13-22 8-22 12Z"/>
          <path fill="#455f27" d="M1 2Q-31 9-26 48L-19 36-19 29-16 32-11 24-11 16-9 20Z"/>
        </g>`).join('')}
        <path fill="#81954b" d="M0 5Q-14-29 8-53Q14-33 5-16L4-22Z"/>
        <path fill="#cf751d" d="M-6 8q-16 11-7 19t7-19M7 7q15 9 9 17T7 7"/>
      </g></g>`;
  }
  const oasis = `<svg class="oasis" viewBox="0 0 380 245" aria-hidden="true">
    <circle class="sunrise" cx="229" cy="101" r="65" fill="#ffbe49"/>
    <g class="birds" fill="none" stroke="#292f18" stroke-width="2.4" stroke-linecap="round">
      <path d="M245 33q10 0 13 6 2-8 12-11m4 19q7-1 9 4 2-6 9-7m-76-23q6-1 9 4 1-5 7-7"/></g>
    <path fill="#f8daa2" d="M24 151Q55 127 93 131Q150 145 206 112T357 150L175 184Z"/>
    <path fill="#daa055" d="M115 148Q172 135 214 108Q243 90 278 109Q228 106 201 153Z"/>
    <path fill="#eebe70" d="M181 153Q276 113 321 133L365 156Z"/>
    <path fill="#849449" d="M18 159q17-19 36-12 10-19 27-7 22-17 46 0 16-8 28 7 8-4 22 3l16 8Z"/>
    ${palm(277,115,.37)}${palm(317,128,.27)}
    <path fill="#52692e" d="M183 152q20-22 45-6 8-12 22-8 15-13 31 2 20-8 33 5 26-5 48 12Z"/>
    <path fill="#fff4d6" d="M171 151v-28h25v10h23v20Z"/>
    <path fill="#af7637" d="M196 123l10 4v6h-10Zm23 10 9 4v15h-9z"/>
    <path fill="#32351a" d="M179 151v-11a5 5 0 0 1 10 0v11Zm24-13h6v6h-6zm-25-10h3v4h-3zm7 0h3v4h-3z"/>
    ${palm(111,71,.85)}${palm(54,116,.4)}
    <path fill="#b2c674" d="M7 159Q90 132 197 155T373 157Q206 299 7 159Z"/>
    <path fill="#25431e" d="M7 159Q57 133 142 153Q101 150 38 178ZM52 186Q117 153 173 154Q117 163 78 198ZM99 207Q143 164 190 156Q155 173 131 217Z"/>
    <path fill="#fff" d="M141 220Q163 184 207 158L220 157Q187 190 185 227Z"/>
    <path fill="#688437" d="M159 224Q169 177 227 154Q314 132 373 157Q286 237 159 224Z"/>
    <path fill="#273f1b" d="M171 226Q254 152 373 157Q257 247 171 226Z"/>
    <path fill="#9eb453" d="M178 224Q269 153 373 157Q264 179 218 224ZM242 219Q291 175 370 158Q302 182 278 210Z"/>
    <path fill="#172d18" d="M7 159Q85 163 192 216L176 227Q96 223 7 159Z"/>
    <path fill="#91ab54" d="M16 166Q107 190 150 224L112 214Z"/>
  </svg>`;

  const survey = `<svg viewBox="0 0 360 300" aria-hidden="true">
    <path fill="#dfe8c5" d="M9 172l94-76 95 26 95-44 59 125-112 61-105-26-124 30Z"/>
    <path fill="#9db65c" d="M103 96l95 26 42 142-105-26Z"/>
    <g stroke="white" stroke-width="6" fill="none"><path d="M15 216l104-46 97 22 104-57M103 96l32 142M198 122l42 142"/></g>
    <path fill="#4a692d" d="M118 173l-100 45-2 45 115-28ZM221 194l21 65 105-58-28-60Z"/>
    <path stroke="#9ab356" stroke-width="5" d="M32 223v26m16-33 2 30m14-38 5 33m11-40 6 36m10-43 7 39m147 10 80-45m-86 32 80-45m-87 32 81-45m-87 31 80-45"/>
    <path fill="#e3884c" d="M123 174l91 21 21 65-97-25Z"/>
    <ellipse cx="178" cy="214" rx="28" ry="10" fill="#713622" opacity=".35"/>
    <ellipse class="signal" cx="178" cy="214" rx="32" ry="13" fill="none" stroke="white" stroke-width="3"/>
    <g class="float-pin">
      <path d="M178 203Q112 125 112 91a66 66 0 1 1 132 0q0 34-66 112" fill="#232915"/>
      <circle cx="178" cy="90" r="43" fill="#fff"/><path d="M178 65v27m0 19v1" stroke="#bc4e2b" stroke-width="12" stroke-linecap="round"/>
    </g>
    ${palm(57,129,.41)}${palm(281,88,.45)}${palm(313,112,.3)}
  </svg>`;
  return { icon, mark, google, oasis, survey };
})();
