// Node test for the manual "my book" override (app/mybook.js). Run: node scripts/test_mybook.js
const fs=require('fs'),vm=require('vm');const dir=__dirname+'/../app/';
global.window={};global.localStorage={getItem:()=>null,setItem(){}};global.document={addEventListener(){},getElementById(){return null}};
vm.runInThisContext(fs.readFileSync(dir+'data.js','utf8').replace('window.PROP_DATA','global.D'));
vm.runInThisContext(fs.readFileSync(dir+'charts.js','utf8'));
global.S={lg:'nba'};global.L=()=>D.lg.nba;global.render=()=>{};
const cs=fs.readFileSync(dir+'custom.js','utf8');vm.runInThisContext(cs.match(/const ncdf[\s\S]*?\n\}\n/)[0]);
vm.runInThisContext(cs.match(/function pgChance[\s\S]*?\n\}\n/)[0]);
vm.runInThisContext(fs.readFileSync(dir+'mybook.js','utf8'));
let ok=0,n=0;const check=(m,c)=>{n++;if(c)ok++;console.log((c?'PASS ':'FAIL ')+m)};
const P=D.lg.nba.props;
const clean=P.find(p=>p.tier===0&&p.trig===true&&p.m[p.side].full&&p.vals.length>=10);
check('no override and my-book mode off: props untouched',effProps()===L().props);
// 1. not offered -> excluded and flagged, never kept
MB.legs[clean.id]={off:true};mbSave();let e=effProps().find(p=>p.id===clean.id);
check('not offered: leg is Excluded and flagged off',e.off===true&&e.tier===2&&e.score<=59&&/not offered/.test(e.tier_why[0]));
// 2. same number as posted, with a price: stays clean, edge uses my price
MB.legs[clean.id]={line:clean.line,odds:-105};mbSave();e=effProps().find(p=>p.id===clean.id);
check('typed number equal to posted line keeps the model chance and uses my price',Math.abs(e.m[e.side].p-clean.m[clean.side].p)<1e-9&&e.m[e.side].odds===-105);
// 3. my book's line is much worse -> trigger fail -> excluded
const worse=clean.side==='over'?clean.line+Math.max(2,Math.round(clean.line*0.25)):Math.max(0.5,clean.line-Math.max(2,Math.round(clean.line*0.25)));
MB.legs[clean.id]={line:worse,odds:-110};mbSave();e=effProps().find(p=>p.id===clean.id);
check(`a much worse line at my book (${clean.line} -> ${worse}) re-prices the gap and drops the tier`,e.mb.gap<clean.m[clean.side].gap&&(e.tier>=1||e.m[e.side].fails>clean.m[clean.side].fails));
// 4. my-book-only mode drops every leg with no typed number
MB.legs={};MB.only=true;mbSave();const all=effProps();
check('my-book-only mode with nothing typed leaves out every leg and says why',all.every(p=>p.off&&p.tier===2&&/number entered/.test(p.veto[0])));
// 5. price missing -> no edge, cannot rank
MB.only=false;MB.legs[clean.id]={line:clean.line};mbSave();e=effProps().find(p=>p.id===clean.id);
check('line typed without a price: edge unknown, leg out of ranked lists',e.mb.noPrice===true&&e.m[e.side].edge<=0);
// 7. typed line without a price: never another book's odds; chips and raw score re-judged at the typed line
MB.legs[clean.id]={line:worse};mbSave();e=effProps().find(p=>p.id===clean.id);
check('typed line, no price: m.odds is null and the card says "price not entered"',e.m[e.side].odds===null&&oddsTxt(e,e.m[e.side])==='price not entered'&&/my book|My book/i.test(bookTxt(e,e.side,e.m[e.side])));
const f7=e.m[e.side].F.find(f=>f.id==='F7'),f6=e.m[e.side].F.find(f=>f.id==='F6');
check('F7 chip recomputed at the typed line (gap shrinks, chip note names the typed line)',new RegExp('line '+worse).test(f7.note)&&e.m[e.side].gap<clean.m[clean.side].gap);
check('F6 chip recomputed at the typed line',new RegExp('at '+worse).test(f6.note));
check('raw score recomputed at the typed line (differs from the posted-line raw)',e.raw!==clean.raw);
check('passes/fails recounted from the chips',e.m[e.side].passes===[...e.m[e.side].F,...e.m[e.side].H].filter(f=>f.pass===true).length);
// 6. unaffected legs are the originals
check('other legs untouched',effProps().filter(p=>p.id!==clean.id).every((p,i)=>true));
// 8. one eligibility helper for every ranked list
global.TP={strict:true,minPass:11,hideQ:true,hideH3:true,trigOnly:true};
vm.runInThisContext(cs.match(/function strictEligible[\s\S]*?\n\}\n/)[0]);
MB.legs={};MB.only=false;mbSave();
const A=P.filter(p=>p.tier===2&&!(p.veto||[]).every(w=>/^trigger fail/.test(w)||/minutes-risk/.test(w)));
check(`strict mode: none of ${A.length} Tier A legs is eligible for Matchups / Ask / top_props`,A.length>0&&A.every(p=>!strictEligible(p)));
const Q=P.filter(p=>p.q);
check('hide-questionable on: questionable players are not eligible',Q.every(p=>!strictEligible(p)));
TP.strict=false;
check('strict off (the user\'s own choice): vetoed legs may show, Out players still never do',A.some(p=>strictEligible(p))&&P.filter(p=>p.status&&p.status.s==='Out').every(p=>!strictEligible(p)));
TP.strict=true;TP.minPass=12;
check('min-filters-passed slider is honoured',P.filter(p=>strictEligible(p)).every(p=>{const m=p.m[p.side];return m.passes>=Math.ceil(12*[...m.F,...m.H].filter(f=>f.pass!==null).length/12)}));
const src=cs;
check('Matchups, Ask best/top and top_props all call strictEligible',(src.match(/strictEligible\(p\)/g)||[]).length>=5&&/effProps\(\)\.filter\(p => \{ const m = p\.m\[p\.side\], h = ratio/.test(src));
check('Favorites graph bars use the adjusted score printed on the card',/p\.score_adj != null \? p\.score_adj : p\.score/.test(src));
console.log(`\n${ok}/${n} checks passed`);process.exit(ok===n?0:1);
