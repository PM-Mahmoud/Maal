import { useCallback, useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { HOME_SAMPLE } from "../../../../../shared/home-sample.mjs";
import { money } from "./HomeCards";

const { hecs, spending } = HOME_SAMPLE;
const spent = spending.categories.reduce((sum, c) => sum + c.amount, 0);
const food = spending.categories.reduce((a, b) => (b.amount > a.amount ? b : a));

/**
 * The homepage film. It starts by itself, muted, once half of it is on screen,
 * plays through once and rests on the logo; it pauses when scrolled away. It
 * waits for Play under Reduce motion or data saver. Movement that starts by
 * itself and runs past five seconds needs a pause control (WCAG 2.2.2).
 */
export function HeroFilm() {
  const video = useRef<HTMLVideoElement>(null);
  // False once the visitor pauses it or it has finished, so scrolling back never restarts it.
  const auto = useRef(true);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [muted, setMuted] = useState(true);

  const play = useCallback(() => {
    void video.current?.play().catch(() => { /* blocked: the Play button is still there */ });
  }, []);

  useEffect(() => {
    const v = video.current;
    if (!v || !("IntersectionObserver" in window)) return;
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (saveData || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) auto.current = false;
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || entry.intersectionRatio < 0.5) v.pause();
      else if (auto.current) play();
    }, { threshold: [0, 0.5] });
    io.observe(v);
    return () => io.disconnect();
  }, [play]);

  const toggle = () => {
    if (playing) { auto.current = false; video.current?.pause(); return; }
    auto.current = true;
    play();
  };
  const sound = () => {
    const v = video.current;
    if (!v) return;
    v.muted = !muted;
    setMuted(!muted);
  };
  const Main = playing ? Pause : ended ? RotateCcw : Play;

  return (
    <figure className="hl-film" aria-label="HelloMaal film with sample figures">
      <video
        ref={video} src="/media/hellomaal-film-questions.mp4" poster="/media/hellomaal-film-questions.jpg" muted playsInline preload="none"
        width={1280} height={720} aria-hidden tabIndex={-1}
        onPlay={() => { setPlaying(true); setEnded(false); }}
        onPause={() => setPlaying(false)}
        onEnded={() => { auto.current = false; setPlaying(false); setEnded(true); }}
      />
      <div className="hl-film-ctl">
        <p>Sample figures. General information only, not financial advice.</p>
        <button type="button" onClick={toggle} aria-label={playing ? "Pause the film" : ended ? "Play the film again" : "Play the film"}><Main strokeWidth={1.75} aria-hidden /></button>
        <button type="button" onClick={sound} aria-label="Film sound" aria-pressed={!muted}>{muted ? <VolumeX strokeWidth={1.75} aria-hidden /> : <Volume2 strokeWidth={1.75} aria-hidden />}</button>
      </div>
      <figcaption className="hs-sr-only">
        The film has music and no speech. Three questions are typed into Ask HelloMaal, and each one is answered.
        “Where is my money going each month?” Mostly food and dining: {money(food.amount)} of the {money(spent)} spent this month.
        “How fast can I clear my HECS?” In about {hecs.years} years, or about {hecs.yearsWithExtra} with an extra {money(hecs.extraMonthly)} a month.
        “Am I on track for retirement?” Your super is on track.
      </figcaption>
    </figure>
  );
}
