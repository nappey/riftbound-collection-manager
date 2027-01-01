// Layer behind the app: the active domain's rune art (from --theme-art), faded,
// or the set pieces of Piltover, Zaun and Noxus. Purely visual: no pointer
// events, hidden from screen readers.

// Piltover theme: a hextech workshop at night, pixel art drawn in Aseprite
// (source: piltover-art/workshop.aseprite). The city drifts behind an arched
// window, a train of gears turns on the wall, and a crystal core glows on the
// bench. The pictures are set in piltover.css. Hidden by every other theme.
function PiltoverLayer() {
  return (
    <div className="piltover-layer">
      <div className="p-stage">
        <div className="p-plane p-city" />
        <div className="p-plane p-wall" />
        <div className="p-gears p-gears-left" />
        <div className="p-gears p-gears-right" />
        <div className="p-plane p-glow" />
        <div className="p-plane p-bench"><div className="p-core" /></div>
      </div>
      <div className="p-dusk" />
    </div>
  );
}

// Zaun theme: a rainy night on the Lanes outside The Last Drop, pixel art
// drawn in Aseprite (source: zaun-art/lanes.aseprite). The wet street ripples
// with the signs' reflections, steam rises from a grate, rain falls in two
// sheets and the pink sign stutters now and then. The pictures are set in
// zaun.css. Hidden by every other theme.
function ZaunLayer() {
  return (
    <div className="zaun-layer">
      <div className="z-stage">
        <div className="z-plane z-street" />
        <div className="z-plane z-sign-off" />
        <div className="z-wet" />
        <div className="z-steam" />
        <div className="z-plane z-cables" />
        <div className="z-rain z-rain-far" />
        <div className="z-rain z-rain-near" />
      </div>
      <div className="z-dusk" />
    </div>
  );
}

// Noxus theme: the Immortal Bastion at dusk, pixel art drawn in Aseprite
// (source: noxus-art/bastion.aseprite). Three planes drift apart with the
// pointer; two standards wave at the screen edges behind a near rampart, and
// embers rise. The pictures are set in noxus.css. Hidden by every other theme.
// [left %, art pixels, duration s, delay s]
const EMBERS = [
  [3, 1, 7, 0], [13, 2, 9, 4.5], [19, 1, 11, 1], [26, 1, 10, 6], [33, 1, 8, 3],
  [41, 2, 12, 7.5], [56, 1, 8, 5], [63, 1, 10, 0.5], [70, 2, 9, 8], [77, 1, 9, 3.5],
  [84, 1, 7, 6.5], [96, 1, 10, 4],
];

function NoxusLayer() {
  return (
    <div className="noxus-layer">
      <div className="n-stage">
        <div className="n-plane n-sky" />
        <div className="n-plane n-keep" />
        <div className="n-plane n-legion" />
      </div>
      <div className="n-standard n-standard-left" />
      <div className="n-standard n-standard-right" />
      <div className="n-stage"><div className="n-plane n-rampart" /></div>
      <div className="n-embers">
        {EMBERS.map(([left, size, dur, delay]) => (
          <span key={left} style={{ left: `${left}%`, '--size': size, animationDuration: `${dur}s`, animationDelay: `${-delay}s` }} />
        ))}
      </div>
      <div className="n-dusk" />
    </div>
  );
}

export default function ThemeBackdrop() {
  return (
    <div className="theme-backdrop" aria-hidden="true">
      <div className="theme-art" />
      <PiltoverLayer />
      <ZaunLayer />
      <NoxusLayer />
    </div>
  );
}
