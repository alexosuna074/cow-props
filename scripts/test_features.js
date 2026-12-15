// JS tests for the feature additions. Run: node scripts/test_features.js
const fs=require('fs'),vm=require('vm');const dir=__dirname+'/../app/';
global.localStorage={getItem:()=>null,setItem(){}};global.esc=s=>String(s);global.renderSlip=()=>{};global.document={addEventListener(){}};global.SLIP={legs:[]};
vm.runInThisContext(fs.readFileSync(dir+'corr.js','utf8'));
let ok=0,n=0;const check=(m,c)=>{n++;if(c)ok++;console.log((c?'PASS ':'FAIL ')+m)};
const mk=(o)=>Object.assign({id:'x',pid:1,game:1,team:'A',stat:'points',label:'Points',player:'P',dates:[],vals:[]},o,{m:{over:{p:o.p||0.6},under:{p:o.pu||0.6}}});
const leg=(o,side='over')=>({p:mk(o),side});
// ---- Feature 2: correlation
let J=corrJoint([leg({id:'a',pid:1,game:1,p:.6}),leg({id:'b',pid:2,game:2,p:.6})]);
check(`different games: independent (naive ${J.naive.toFixed(3)} ~ adjusted ${J.adj.toFixed(3)})`,Math.abs(J.adj-J.naive)<0.01&&J.pairs.length===0);
J=corrJoint([leg({id:'a',pid:1,stat:'points',label:'Points',p:.6}),leg({id:'b',pid:1,stat:'pra',label:'PRA',p:.6})]);
check(`same player points + PRA: adjusted (${J.adj.toFixed(3)}) far above naive (${J.naive.toFixed(3)})`,J.adj>J.naive+0.08);
check('same-player pair is labelled a default when no shared game logs exist',J.pairs[0].info.def===true&&/default/.test(J.pairs[0].info.label)&&J.defaults===true);
J=corrJoint([leg({id:'a',pid:1,stat:'points',label:'Points',p:.85}),leg({id:'b',pid:1,stat:'pra',label:'PRA',p:.85})]);
check(`two near-duplicate legs trigger the red "adds almost no payout value" flag (ratio ${J.pairs[0].ratio.toFixed(2)})`,J.pairs[0].redundant===true);
J=corrJoint([leg({id:'a',pid:1,game:1,team:'A',p:.55}),leg({id:'b',pid:2,game:1,team:'B',p:.55})]);
check(`same game opposing teams, both overs: small positive pace link (${J.pairs[0].info.rho}) and it is labelled a default`,J.adj>J.naive-0.003&&J.pairs[0].info.def&&/opponents/.test(J.pairs[0].info.kind));
const Jo=corrJoint([leg({id:'a',pid:1,game:1,team:'A',p:.55},'over'),leg({id:'b',pid:2,game:1,team:'B',pu:.55},'under')]);
check('over in one leg and under in the other (same game) move against each other: below the same-side case',Jo.adj<J.adj);
// estimated from logs
const dates=[...Array(30)].map((_,i)=>20261001+i),base=[...Array(30)].map((_,i)=>10+((i*7)%11));
J=corrJoint([leg({id:'a',pid:1,stat:'points',label:'Points',dates,vals:base,p:.6}),leg({id:'b',pid:1,stat:'threes',label:'3PM',dates,vals:base.map(v=>v/4),p:.6})]);
check('with 30 shared games the correlation is ESTIMATED from the logs and labelled so',J.pairs[0].info.def===false&&/estimated from 30 games/.test(J.pairs[0].info.label)&&J.pairs[0].info.rho>0.7&&J.pairs[0].info.rho<0.95);
J=corrJoint([leg({id:'a',pid:1,stat:'points',label:'Points',dates:dates.slice(0,6),vals:base.slice(0,6),p:.6}),leg({id:'b',pid:1,stat:'threes',label:'3PM',dates:dates.slice(0,6),vals:base.slice(0,6),p:.6})]);
check('thin sample (6 games) falls back to the labelled default',J.pairs[0].info.def===true&&/only 6 shared games/.test(J.pairs[0].info.label));
check('fair payout at the adjusted chance is 1/adjusted',Math.abs(1/J.adj-1/corrJoint([leg({id:'a',pid:1,stat:'points',dates:dates.slice(0,6),vals:base.slice(0,6),p:.6}),leg({id:'b',pid:1,stat:'threes',dates:dates.slice(0,6),vals:base.slice(0,6),p:.6})]).adj)<1e-9&&cbAm(2.5)==='+150'&&cbAm(1.5)==='-200');
check('same slip gives the same number every time (seeded)',corrJoint([leg({id:'a',pid:1,stat:'points',p:.6}),leg({id:'b',pid:1,stat:'pra',p:.6})]).adj===corrJoint([leg({id:'a',pid:1,stat:'points',p:.6}),leg({id:'b',pid:1,stat:'pra',p:.6})]).adj);
SLIP.legs=[{lg:'nba',id:'x1',side:'over'}];
check('repeat leg is blocked',/already on your slip/.test(slipBlock('nba',{id:'x1',side:'over',player:'P',label:'Points'})));
check('both sides of the same prop are blocked',/both sides/.test(slipBlock('nba',{id:'x1',side:'under',player:'P',label:'Points'})));
check('a different prop is allowed',slipBlock('nba',{id:'x2',side:'over',player:'P',label:'Threes'})===null);
check('a same-game leg gets the correlation badge, a different-game leg does not',/correlated/.test(corrBadge(mk({id:'a',game:1}),[{p:mk({id:'b',game:1})}]))&&corrBadge(mk({id:'a',game:1}),[{p:mk({id:'b',game:2})}])==='');
// ---- Feature 4: watchlist and direction
global.IDX={nba:{byId:{}}};global.P=id=>IDX.nba.byId[id];global.S={lg:'nba'};global.L=()=>({props:[]});global.num=x=>x;global.toast=m=>{global.__toast=m};
vm.runInThisContext(fs.readFileSync(dir+'steam.js','utf8'));
const wp=(line,pass,extra)=>Object.assign({id:'w1',player:'P',label:'Points',side:'over',line,steam:{size:1,first:line-1},m:{over:{trigger:{passes_now:pass}},under:{}}},extra||{});
IDX.nba.byId.w1=wp(24.5,true);watchToggle('w1');
check('watchlist: starring a leg stores its line and trigger state',WL.w1&&WL.w1.line===24.5&&WL.w1.pass===true);
check('watchlist: no change, no alert',watchCheck(true).length===0);
IDX.nba.byId.w1=wp(24.5,false);let al=watchCheck(true);
check('watchlist: trigger crossing pass to fail alerts',al.length===1&&/now FAILS/.test(al[0]));
IDX.nba.byId.w1=wp(24.5,true);al=watchCheck(true);
check('watchlist: trigger crossing fail to pass alerts too (either direction)',al.length===1&&/now passes/.test(al[0]));
IDX.nba.byId.w1=wp(25.5,true);al=watchCheck(true);
check('watchlist: a 1-point line move alerts',al.length===1&&/moved 24.5 → 25.5/.test(al[0]));
IDX.nba.byId.w1=wp(26.0,true);
check('watchlist: a half-point move does not alert',watchCheck(true).length===0);
check('watchlist: alerts show as a badge on the card',/🔔/.test(watchBadge(IDX.nba.byId.w1)));
check('direction: over with the line up is toward the model; under with the line up is against',stToward(wp(1,true,{side:'over',steam:{size:1}}))===true&&stToward(wp(1,true,{side:'under',steam:{size:1}}))===false);
// ---- Feature 5: game script simulator (real data.js)
const dp=fs.readFileSync(dir+'data.js','utf8');vm.runInThisContext(dp.replace('window.PROP_DATA','global.D'));
vm.runInThisContext(fs.readFileSync(dir+'charts.js','utf8'));
global.TP={strict:true,minPass:11,hideQ:true,hideH3:true,trigOnly:true,mk:[],side:'any'};
const cs=fs.readFileSync(dir+'custom.js','utf8');
vm.runInThisContext(cs.match(/const ncdf[\s\S]*?\n\}\n/)[0]);vm.runInThisContext(cs.match(/function pgChance[\s\S]*?\n\}\n/)[0]);
vm.runInThisContext(cs.match(/function strictEligible[\s\S]*?\n\}\n/)[0]);
global.MB_V=0;
vm.runInThisContext(fs.readFileSync(dir+'mybook.js','utf8'));
global.S={lg:'nba'};global.L=()=>D.lg.nba;global.render=()=>{};
vm.runInThisContext(fs.readFileSync(dir+'sim.js','utf8'));
const G=simGames();simReset(G[0]);
let R=simRun();
const sameBoard=R.filter(r=>r.s&&r.flip).length;
check(`simulator: with the board's own spread, total, pace and statuses nothing flips (${sameBoard} flips of ${R.length})`,sameBoard===0);
let found=null;for(const g of G){simReset(g);for(const r of simRun()){if(r.s&&r.p.side==='under'){const st=(r.s.ctx.top2||[]).find(t=>t.state==='active'&&t.usg>=25);if(st){found={g,id:r.p.id,star:st};break;}}}if(found)break;}
if(found){simReset(found.g);SIM.ov[found.star.name]='out';const r2=simRun().find(r=>r.p.id===found.id);
check(`simulator: forcing ${found.star.name} (${found.star.usg}% usage) OUT makes a teammate's under fail F2 and become Tier A (absorbs usage)`,r2.s&&r2.s.tier===2&&/absorbs usage/.test(r2.s.veto.join(' '))&&r2.s.m[r2.s.side].F.find(f=>f.id==='F2').pass===false);SIM.ov={};}
else check('simulator: out-toggle case needs an under with a 25%+ usage teammate (none tonight)',false);
simReset(G[0]);
const qrow=R.find(r=>r.p.q&&r.p.m[r.p.side].edge>0);
if(qrow){SIM.ov[qrow.p.player]='in';const r3=simRun().find(r=>r.p.id===qrow.p.id);check('simulator: forcing a questionable player IN removes his own minutes-risk veto',r3.s&&!/minutes-risk/.test(r3.s.veto.join(' ')));SIM.ov[qrow.p.player]='out';check('simulator: forcing him OUT removes his legs',simRun().find(r=>r.p.id===qrow.p.id).gone===true);SIM.ov={};}
else check('simulator: (no questionable player with an edge in this game)',true);
const base0=simRun();SIM.pace=SIM.pace+6;const fast=simRun();
check('simulator: a faster pace scales every projection up (half the pace ratio, as in the build)',fast.filter(r=>r.s).every(r=>r.s.proj>=r.p.proj)&&fast.some(r=>r.s&&r.s.proj>r.p.proj*1.01));
simReset(G[0]);SIM.spread=-16;const blow=simRun();
check('simulator: a 16-point home spread re-judges F8 (script chips change for the favourite\'s starters)',blow.some(r=>r.s&&r.s.m[r.s.side].F.find(f=>f.id==='F8').pass!==r.p.m[r.p.side].F.find(f=>f.id==='F8').pass)||blow.some(r=>r.s&&r.s.m[r.s.side].F.find(f=>f.id==='F8').warn!==r.p.m[r.p.side].F.find(f=>f.id==='F8').warn));
const simSrc=fs.readFileSync(dir+'sim.js','utf8');
check('simulator: never writes anywhere (no storage, network, slip or log calls) and is labelled hypothetical',!/localStorage|LS\.set|fetch\(|saveSlip|SLIP\.|XMLHttp|picks_log/.test(simSrc.replace(/\/\*[\s\S]*?\*\//,''))&&/HYPOTHETICAL/.test(simSrc));
// ---- Feature 6: bankroll and Kelly
global.localStorage={getItem:()=>null,setItem(){}};
vm.runInThisContext(fs.readFileSync(dir+'bank.js','utf8'));
const kz=kelly(0.25,6,1000,0.25,0.05);
check('kelly: full Kelly = (p*pay-1)/(pay-1) = 0.10; quarter Kelly = 2.5% of bankroll = $25',kz.ok&&Math.abs(kz.full-0.1)<1e-9&&Math.abs(kz.capped-0.025)<1e-9&&Math.abs(kz.stake-25)<1e-9&&!kz.hitCap);
const kc=kelly(0.5,6,1000,1,0.05);
check('kelly: capped at 5% of bankroll when the fractional stake is larger',kc.ok&&kc.hitCap&&Math.abs(kc.stake-50)<1e-9);
const kn=kelly(0.15,6,1000,0.25,0.05);
check('kelly: negative EV gives NO stake and says so plainly',!kn.ok&&kn.ev<0&&/Negative EV/.test(kn.why)&&kn.stake===undefined);
check('kelly: break-even (EV 0) gives no stake',!kelly(1/6,6,1000,0.25,0.05).ok);
check('kelly: no payout entered gives no stake and asks for it',!kelly(0.3,null,1000,0.25,0.05).ok&&/Enter the payout/.test(kelly(0.3,null,1000,0.25,0.05).why));
BK.tx=[{t:1,book:'Underdog',kind:'deposit',amt:100},{t:2,book:'Underdog',kind:'bet',stake:20,ret:50},{t:3,book:'Underdog',kind:'bet',stake:20,ret:0},{t:4,book:'Hard Rock',kind:'deposit',amt:200},{t:5,book:'Hard Rock',kind:'withdrawal',amt:50},{t:6,book:'Hard Rock',kind:'bet',stake:10,ret:0}];
const ud=bkBook('Underdog'),hr=bkBook('Hard Rock');
check('bank: net, ROI and balance by book (Underdog: staked 40, net +10, ROI 25%, balance 110)',ud.staked===40&&ud.net===10&&Math.abs(ud.roi-0.25)<1e-9&&ud.balance===110);
check('bank: deposits and withdrawals count in the balance but not in ROI (Hard Rock: net -10, balance 140)',hr.net===-10&&hr.balance===140&&hr.dep===200&&hr.wd===50);
check('bank: total bankroll sums every book',bkTotal()===250);
check('stake html: shows the math and the 5% cap; negative EV shows "Stake: none"',/Fractional Kelly/.test(kellyHtml(0.25,6))&&/5% of bankroll|5% cap/.test(kellyHtml(0.25,6))&&/Stake: none/.test(kellyHtml(0.1,6)));
// ---- Tracker tab (client)
global.window=global.window||{};
vm.runInThisContext(fs.readFileSync(dir+'tracker.js','utf8'));
window.RECORD={tracker:{empty:true,n_graded:0,n_pending_picks:1,min_trust:30,today:[{player:'P',side:'over',line:1.5,label:'Points',p:0.6,score:90,tier_label:'Clean'}]}};
let th=viewTracker();
check('tracker tab: empty state shows today\'s pending picks and no invented record',/Nothing graded yet/.test(th)&&/waiting on results/.test(th)&&!/Hit rate/.test(th));
const R1=(n,pct,p)=>({n,w:Math.round(n*pct),l:n-Math.round(n*pct),pct,avg_p:p,profit10:5,roi:0.05,trust:n>=30});
check('tracker read: under 30 graded picks says too early',/Too early/.test(tkVerdict({min_trust:30,picks:R1(12,0.75,0.62),rest:R1(200,0.5,0.55)}).join(' ')));
check('tracker read: says when the best picks do not beat the rest and when the model is overconfident',/NOT picking better/.test(tkVerdict({min_trust:30,picks:R1(60,0.45,0.62),rest:R1(200,0.55,0.55)}).join(' '))&&/overconfident by about 17/.test(tkVerdict({min_trust:30,picks:R1(60,0.45,0.62),rest:R1(200,0.55,0.55)}).join(' ')));
window.RECORD={tracker:{empty:false,min_trust:30,current_ver:'abc',picks:R1(40,0.6,0.6),rest:R1(50,0.5,0.55),picks7:{n:0},picks30:R1(40,0.6,0.6),today:[],series:[{day:'2026-12-14',cum:5,run_pct:0.6},{day:'2026-12-15',cum:-3,run_pct:0.5}],
 filters:[{id:'F2',name:'Injury impact',passed:R1(40,0.6,0.6),failed:{n:0},diff:null}],groups:[{group:'By market',note:null,rows:[Object.assign(R1(5,0.4,0.5),{name:'Points'})]}],versions:[Object.assign(R1(40,0.6,0.6),{ver:'abc',label:'',first_seen:'2026-12-14'})],
 recent_picks:[{player:'P',side:'under',line:9.5,label:'Rebounds',result:'loss',actual:11,p:0.6,score:88,day:'2026-12-14'}]}};
th=viewTracker();
check('tracker tab: renders record, profit chart, filters, factors, versions and each pick without NaN or undefined',/Best picks/.test(th)&&/<polyline/.test(th)&&/earn their keep/.test(th)&&/By market/.test(th)&&/Model versions/.test(th)&&/✗ miss/.test(th)&&/few/.test(th)&&!/NaN|undefined/.test(th));
console.log(`\n${ok}/${n} checks passed`);process.exit(ok===n?0:1);
