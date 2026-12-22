import { Icon } from "@/components/icons";
import { ChevronDown } from "@/components/chevron-down";

const steps = [
  { title: "Najdeme odpovídající faktury", description: "U každého návrhu uvidíte důvod." },
  { title: "Vyřešíte nejasné položky", description: "Přiřadíte je, rozdělíte, nebo necháte být." },
  { title: "Potvrdíte zaúčtování", description: "Bez potvrzení se nic nezapíše. Jen při zapnutém automatu se jednoznačné shody zpracují samy." },
];

function ProcessSteps() {
  return <ol>{steps.map(step => <li key={step.title}><strong>{step.title}</strong><span>{step.description}</span></li>)}</ol>;
}

export function BankMatchingProcessInfo() {
  return <>
    <aside className="gpc-safety-card" aria-label="Jak funguje párování plateb">
      <span className="gpc-safety-icon"><Icon name="check"/></span>
      <h3>Párování pod kontrolou</h3>
      <ProcessSteps/>
    </aside>
    <details className="gpc-mobile-info">
      <summary>
        <span className="gpc-info-icon"><Icon name="statement"/></span>
        <span><strong>Párování pod kontrolou</strong></span>
        <ChevronDown/>
      </summary>
      <ProcessSteps/>
    </details>
  </>;
}
