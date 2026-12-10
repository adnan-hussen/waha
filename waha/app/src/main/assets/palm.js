// Build the illustration once. Android WebView animates the layer transforms.
function animatePalm(stage) {
  function picture(viewBox, shapes) {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="'+viewBox+'">'+shapes+'</svg>';
    return '<img alt="" draggable="false" src="data:image/svg+xml,'+encodeURIComponent(svg)+'">';
  }
  function path(d, color) {
    return '<path d="'+d+'" fill="'+color+'"/>';
  }

  let soil = '<ellipse cx="240" cy="271" rx="126" ry="18" fill="#e9e5d4"/>';
  soil += path('M89 215l151 43v23L89 236z','#af7950');
  soil += path('M240 258l145-51v23l-145 51z','#926444');
  soil += path('M89 215l143-50 153 42-145 51z','#dec592');
  for (let i=1;i<=6;i++) soil += path('M'+(104+i*18)+' '+(211-i*6.3)+'l130 37 4-1-130-37z','#ceb17c');

  let trunk = path('M1 110L7 0h8l9 110-12 3z','#a87950')+path('M13 0h3l8 110-10 2z','#815d40');
  for(let y=10;y<106;y+=11) trunk+=path('M5 '+y+'l11-5-4 6z','#bd9060');

  const leaves=[
    [-61,103,70,'#538457'],[48,113,77,'#487b4e'],[-22,99,43,'#66995a'],
    [107,102,107,'#437d4a'],[-113,97,108,'#356f49'],[85,121,98,'#659551'],
    [-82,124,100,'#598d50'],[75,73,111,'#295e40'],[-65,63,101,'#2d6744']
  ];
  const fronds=leaves.map(([reach,lift,droop,color],index)=>{
    const rib=u=>[reach*u,-lift*u+droop*u*u];
    let shape='<path d="M0 0Q'+[reach/2,-lift/2,...rib(1)].join(' ')+'" stroke="'+color+'" stroke-width="1.7" fill="none"/>';
    for(let i=1;i<=18;i++){
      const u=i/20, [x,y]=rib(u+.04), length=4+15*Math.sin(Math.PI*u);
      for(const tip of [length,-length*.62]){
        shape+=path('M'+rib(u)+'L'+[x+Math.sign(reach)*length*.7,y+tip]+' '+[x,y]+'z',color);
      }
    }
    return '<div class="frond" style="--period:'+(4.2+index*.11)+'s;--delay:'+(1.7+index*.06)+'s">'+picture('-130 -80 260 145',shape)+'</div>';
  }).join('');
  stage.innerHTML=picture('0 0 480 320',soil)+'<div class="tree-growth"><div class="palm-trunk">'+picture('0 0 24 114',trunk)+'</div><div class="palm-crown">'+fronds+'</div></div>';
}
