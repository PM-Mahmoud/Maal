import { useRef, useState } from "react";
import { Play, X } from "lucide-react";

// "Watch the film" under the homepage headline: a 15-second product film in a
// dialog. Nothing downloads until it is opened.
export function FilmButton() {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);

  const [opened, setOpened] = useState(false);

  const open = () => {
    setOpened(true);
    dialog.current?.showModal();
    const v = video.current;
    if (!v) return;
    v.currentTime = 0;
    void v.play().catch(() => { /* the player's own Play button is still there */ });
  };

  return (
    <>
      <button type="button" className="hl-film-btn" onClick={open} aria-haspopup="dialog">
        <Play size={16} strokeWidth={1.75} aria-hidden />Watch the film<span>15 seconds</span>
      </button>
      <dialog
        ref={dialog}
        className="hl-film"
        aria-label="HelloMaal film"
        aria-describedby="hl-film-text"
        onClose={() => video.current?.pause()}
        onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
      >
        <div className="hl-film-in">
          <button type="button" className="hl-film-x" aria-label="Close the film" onClick={() => dialog.current?.close()}>
            <X size={20} strokeWidth={1.75} aria-hidden />
          </button>
          <video ref={video} src="/media/hellomaal-film.mp4" poster={opened ? "/media/hellomaal-film.jpg" : undefined} controls playsInline preload="none" width={1600} height={900} />
          <p>Sample figures. General information only, not financial advice.</p>
          <p id="hl-film-text" className="hs-sr-only">
            The film has music and no speech. Savings of $43,210, super of $79,228, investments of $80,082 and a HECS-HELP debt
            of $18,200 add up to a net worth of $184,320. The HelloMaal Score fills to 72 out of 100. The question “How is my
            net worth tracking?” is answered: up $2,140 this month, most of it from saving.
          </p>
        </div>
      </dialog>
    </>
  );
}
