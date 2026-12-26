import { stageTitle } from "../../components/controls.ts";
import { EvidenceWindow, type Sight } from "../runs/[id]/evidence-window.tsx";
import { SECOND_TRY, toneOf } from "../runs/[id]/person-tones.ts";
import reported from "./example/reported.webp";
import replayed from "./example/replayed.webp";

const MAYA = toneOf(0);
const ADDRESS = "recurro.example";

const SIGHTS: Sight[] = [
  { id: "reported", src: reported.src, who: "Maya", tone: MAYA, address: ADDRESS, caption: "Maya saw", words: "With the filter on instalments, the list says nothing matches. The full list has the fridge, paid in 10 instalments.", alt: "Recurro's charges filtered to instalments: no charge matches this billing cycle" },
  { id: "replayed", src: replayed.src, who: "Second try", tone: SECOND_TRY, address: ADDRESS, caption: "Second try saw", words: "The same steps led to the same empty list.", alt: "The same page in the second try: no charge matches this billing cycle" },
];

export function ExampleDefect() {
  return (
    <section aria-labelledby="example-defect" className="stage rounded-stage p-2.5 max-sm:-mx-3 max-sm:rounded-2xl sm:p-4 wide:mt-1">
      <div className="px-2 pt-1.5 pb-4">
        <p className="text-muted">What you get back. A real find in Recurro, our demo app, recreated in English.</p>
        <h2 id="example-defect" className={`mt-1.5 ${stageTitle}`}>The instalments filter hides the fridge instalment</h2>
      </div>
      <EvidenceWindow sights={SIGHTS} confirmed />
      <p className="px-2 pt-4 pb-1.5">A second AI agent followed Maya&apos;s steps, not knowing what was wrong, and saw it too. Only then do we call it confirmed.</p>
    </section>
  );
}
