import { Fragment, type ReactNode } from "react";
import { C, Card } from "./soft";

/*
 * GREY SHAPES for a page whose frame can be drawn and whose list, card or form
 * is still on its way.
 *
 * A shape is the thing it stands for with the words taken out: the page's own
 * Card with the page's own padding, and a Bone for each line of text at that
 * text's size. So the height is right because it is made the same way, and
 * nothing moves when the words arrive. The cards stand still and white; only
 * what is grey breathes. Change a card's padding or a line's
 * size and its shape in the same file has to change with it;
 * `npm run check:clock` (part shapes) measures the one against the other.
 */

/**
 * ALL SHAPES ON A PAGE BREATHE TOGETHER, whenever each of them arrived. Those
 * drawn in the same frame do so by themselves and cost nothing. Shapes that
 * join others, or take over from others that have just gone, are set to the
 * time the first ones began: once a frame for the whole page, just before it
 * is painted. Asking every shape made the browser work out the page's style
 * once for each, and the page came later for it.
 */
let breathing = 0, began = 0, gone = -Infinity, asked = false;
const inStep = (el: HTMLElement | null) => {
  if (!el) return;
  const now = performance.now();
  if (!breathing && now - gone > 100) began = now;
  else if (!asked && now - began > 50) {
    asked = true;
    requestAnimationFrame(() => {
      asked = false;
      for (const a of document.getAnimations()) if ((a as CSSAnimation).animationName === "bone-pulse") a.startTime = began;
    });
  }
  breathing++;
  return () => { breathing--; gone = performance.now(); };
};

/** Shapes that breathe, straight on the page or in a card already drawn. In a Skeleton, or beside one. */
export function Pulse({ children, className = "", style }: {
  children?: ReactNode; className?: string; style?: React.CSSProperties;
}) {
  return <span ref={inStep} aria-hidden className={`bone-pulse block ${className}`} style={style}>{children}</span>;
}

/** Shapes, and "Laddar…" to a screen reader. `className` places them on the page. */
export function Skeleton({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="sr-only">Laddar…</span>
      <div ref={inStep} aria-hidden>{children}</div>
    </div>
  );
}

/** The page's Card, with shapes in it. `pad` and `className` are what the real one has. */
export function BoneCard({ radius, shadow, pad = "p-[18px] pb-5", className = "", children }: {
  radius?: number; shadow?: string; pad?: string; className?: string; children: ReactNode;
}) {
  return <Card radius={radius} shadow={shadow} pad=""><div className={`bone-pulse ${pad} ${className}`}>{children}</div></Card>;
}

/** The same shape n times. */
export const repeat = (n: number, shape: ReactNode) =>
  Array.from({ length: n }, (_, i) => <Fragment key={i}>{shape}</Fragment>);

/**
 * One line of text set at `t` px: as tall as the line (1.5, or `line`), with a
 * bar in the middle as tall as its letters. In a row give `w` in px.
 */
export function Bone({ t = 15, w, line = t * 1.5, strong = false, className = "" }: {
  t?: number; w: number | string; line?: number;
  /** Darker: a name or a figure among other lines, and any line straight on the page's ground. */
  strong?: boolean;
  className?: string;
}) {
  // One element: the line's height is the bar and a clear edge over and under it.
  const bar = Math.round(t * 0.7), edge = (line - bar) / 2;
  return (
    <span
      aria-hidden
      className={`block max-w-full border-solid border-transparent bg-clip-padding ${className}`}
      style={{
        width: w, height: line, borderWidth: `${edge}px 0`, borderRadius: `${bar / 2}px / ${line / 2}px`,
        backgroundColor: strong ? C.hairline : C.panel,
      }}
    />
  );
}

/** A solid shape: a field, a button (`pill`), a picture. `strong` for a button on the page's ground. */
export function BoneBox({ h = 52, w, radius = 14, pill = false, strong = false, className = "" }: {
  h?: number; w?: number; radius?: number; pill?: boolean; strong?: boolean; className?: string;
}) {
  return <span aria-hidden className={`block ${className}`} style={{ height: h, width: w, borderRadius: pill ? h / 2 : radius, background: strong ? C.hairline : C.panel }} />;
}

/** SoftField: the label, its help line and the field. */
export function BoneField({ help = false }: { help?: boolean }) {
  return (
    <span className="block">
      <Bone t={12} w={76} className={help ? "mb-[2px]" : "mb-[6px]"} />
      {help && <Bone t={14} w={150} className="mb-[6px]" />}
      <BoneBox />
    </span>
  );
}

/** SectionLabel, or a day's heading with its count at the right edge. */
export function BoneLabel({ w = 104, right }: { w?: number; right?: number }) {
  return (
    <Pulse className="px-1 pb-[10px]">
      <span className="flex justify-between"><Bone t={12} w={w} strong />{right && <Bone t={12} w={right} strong />}</span>
    </Pulse>
  );
}

/** A shift as Mina pass and Öppna pass draw it; `action` is Boka Pass. */
export function BoneShift({ action = false }: { action?: boolean }) {
  return (
    <BoneCard radius={14} pad="px-4 pb-[14px] pt-[15px]">
      <span className="mb-[3px] flex items-baseline justify-between"><Bone t={18} w={168} strong /><Bone w={40} /></span>
      <Bone w="72%" className="mb-3" />
      <span className="flex items-center justify-between"><Bone t={16} w={104} strong /><Bone t={13} w={72} /></span>
      {action && <BoneBox h={56} pill className="mt-[14px]" />}
    </BoneCard>
  );
}

/** The line under the title of Bekräfta and Granska dagen, which takes two. */
export const boneSubtitle = <Pulse><Bone w="86%" strong /><Bone w="52%" strong /></Pulse>;

/** Bekräfta and Granska dagen: the day, the project, and a card per person. */
export function BoneDay({ review = false }: { review?: boolean }) {
  return (
    <Skeleton className="px-4 pt-[2px]">
      <Pulse className="px-1">
        <Bone t={12} w={104} strong className="mb-[2px]" />
        <Bone t={26} w="62%" strong />
        {review
          ? <span className="mt-[14px] block"><Bone w="86%" strong /><Bone w="82%" strong /><Bone w="34%" strong /></span>
          : <Bone w="72%" strong className="mt-[2px]" />}
      </Pulse>
      {repeat(2, (
        <div className="pt-[14px]">
          <BoneCard>
            <Bone t={18} w="54%" strong />
            <Bone t={14} w="48%" className="mb-3 mt-[2px]" />
            <span className="mb-[14px] grid grid-cols-2 gap-[10px]"><BoneField /><BoneField /></span>
            <BoneField />
          </BoneCard>
        </div>
      ))}
    </Skeleton>
  );
}
