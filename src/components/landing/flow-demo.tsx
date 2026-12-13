"use client";
import { useEffect, useRef, useState } from "react";
import "./flow-demo.css";

const cz = [
  ["Faktura je venku.", "Ateliér Lípa má zaplatit 48 000 Kč do 12. března. Pokud peníze nedorazí, na další den je připravená upomínka."],
  ["Peníze dorazily.", "Ve výpisu přibyla příchozí platba. Splatno ji porovná s otevřenými fakturami."],
  ["Částka i symbol sedí.", "Částka 48 000 Kč a variabilní symbol 2026108 propojí platbu s fakturou ateliéru."],
  ["Zaplaceno. Hotovo.", "Zůstatek faktury je nulový. Splatno ruší plánovanou upomínku a klientovi už nic neposílá."],
];
const en = [
  ["Invoice sent.", "Ateliér Lípa owes CZK 48,000 by 12 March. A reminder is scheduled for the following day if the invoice remains unpaid."],
  ["Payment received.", "An incoming payment appears on the bank statement. Splatno checks it against open invoices."],
  ["Both details match.", "The amount of CZK 48,000 and payment reference 2026108 link the transaction to the studio’s invoice."],
  ["Paid. All done.", "The outstanding balance is zero. Splatno cancels the scheduled reminder and the customer receives no extra email."],
];
export function FlowDemo({ english=false }: { english?: boolean }) {
  const root=useRef<HTMLDivElement>(null);
  const [step,setStep]=useState(0);
  const [enabled,setEnabled]=useState(false);
  useEffect(()=>{
    const node=root.current;
    if(!node) return;
    let frame=0;
    const reduced=matchMedia("(prefers-reduced-motion: reduce)");
    const draw=()=>{
      frame=0;
      const rect=node.getBoundingClientRect();
      if(rect.height===0) return;
      const p=Math.min(1,Math.max(0,(100-rect.top)/Math.max(1,rect.height-innerHeight)));
      node.style.setProperty("--progress",String(p));
      node.style.setProperty("--wire",String(Math.max(0,Math.min(1,(p-.34)/.32))));
      node.style.setProperty("--turn",String(Math.max(0,Math.min(1,(p-.64)/.2))));
      setStep(p<.21?0:p<.48?1:p<.78?2:3);
    };
    const queue=()=>{if(!frame)frame=requestAnimationFrame(draw)};
    const sync=()=>{setEnabled(!reduced.matches);queue()};
    const resize=new ResizeObserver(queue);
    resize.observe(node);
    sync();
    reduced.addEventListener("change",sync);
    window.addEventListener("scroll",queue,{passive:true});
    window.addEventListener("resize",queue);
    return ()=>{resize.disconnect();cancelAnimationFrame(frame);reduced.removeEventListener("change",sync);window.removeEventListener("scroll",queue);window.removeEventListener("resize",queue)};
  },[]);
  const t=(a:string,b:string)=>english?b:a;
  const story=english?en:cz;
  const amount=t("48 000 Kč","CZK 48,000");
  const paid=step===3;
  const reference=t("VS 2026108","Ref. 2026108");
  return <div className="flow-demo" ref={root} data-step={step} data-motion-enabled={enabled}>
    <div className="fd-pin">
      <div className="fd-caption">
        <div className="fd-top"><span>{t("Ukázková faktura","Demo invoice")}</span><b>0{step+1} / 04</b></div>
        <div className="fd-meter"><i/></div>
        <div className="fd-text" key={step}><h3>{story[step][0]}</h3><p>{story[step][1]}</p></div>
        <div className="fd-scroll">{paid?t("✓ Případ uzavřen","✓ Complete"):t("↓ Pokračujte posunutím stránky","↓ Scroll to continue")}</div>
      </div>
      <div className="fd-doc">
        <div className="fd-head"><strong>FV 2026–108</strong><span>{paid?t("Zaplaceno","Paid"):t("Čeká na úhradu","Awaiting payment")}</span></div>
        <div className="fd-body">
          <div className="fd-row"><span>Ateliér Lípa</span><strong>{amount}</strong></div>
          <div className="fd-row"><small>{t("Splatnost 12. 3.","Due 12 Mar")}</small><mark>{reference}</mark></div>
          <div className="fd-line"><i/><b>✓</b></div>
          <div className="fd-row"><span>{t("Výpis z banky","Statement")}</span><strong className="fd-in">{step?"+"+amount:"—"}</strong></div>
          <div className="fd-row"><small>{step?t("Přijato 11. 3.","Received 11 Mar"):t("Bez příchozí platby","No payment yet")}</small><mark>{step?reference:""}</mark></div>
        </div>
        <div className="fd-out"><div className="fd-row"><span>{t("Zbývá uhradit","Outstanding")}</span><strong>{paid?t("0 Kč","CZK 0"):amount}</strong></div>
        <div className="fd-mail"><span>{t("Upomínka 13. 3.","Reminder 13 Mar")}</span> {paid?t("· Zrušena","· Cancelled"):t("· Naplánována","· Scheduled")}</div></div>
      </div>
    </div>
  </div>;
}
