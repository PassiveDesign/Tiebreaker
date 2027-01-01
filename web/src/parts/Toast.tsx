// The one message at the foot of the screen, with its offer to undo. It is drawn right after the
// page's heading, so that Tab from there reaches Undo before anything in the list.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { messageOf } from "../api/client";

export interface Message {
  text: string;
  undo?: () => Promise<void>;
}

const Context = createContext<(message: Message) => void>(() => {});
const Place = createContext<(place: HTMLElement | null) => void>(() => {});
const SHOWN_MS = 10_000;
const SAID = "said";

export function useToast(): (message: Message) => void {
  return useContext(Context);
}

/** For the page's heading: where the message is drawn. */
export function useToastPlace(): (place: HTMLElement | null) => void {
  return useContext(Place);
}

/** The message as seen. It stays while the focus or the pointer is on it. */
function Shown({
  message,
  until,
  onGone,
  onUndo,
}: {
  message: Message;
  until: MutableRefObject<number>;
  onGone: () => void;
  onUndo: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const [pointed, setPointed] = useState(false);
  const held = focused || pointed;
  const was = useRef(false);

  useEffect(() => {
    if (held) {
      was.current = true;
      return;
    }
    // Let go: the whole time again.
    if (was.current) until.current = Date.now() + SHOWN_MS;
    was.current = false;
    const timer = window.setTimeout(onGone, Math.max(0, until.current - Date.now()));
    return () => window.clearTimeout(timer);
  }, [held]);

  return (
    <div
      className="toast"
      onPointerEnter={() => setPointed(true)}
      onPointerLeave={() => setPointed(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      {/* Said once by the region that is always there. */}
      <span aria-hidden="true">{message.text}</span>
      {message.undo ? (
        <button type="button" aria-describedby={SAID} onClick={onUndo}>
          Undo
        </button>
      ) : null}
    </div>
  );
}

/** One message at a time, for ten seconds. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<(Message & { number: number }) | null>(null);
  const [place, setPlace] = useState<HTMLElement | null>(null);
  const until = useRef(0);
  const count = useRef(0);
  const show = useCallback((next: Message) => {
    until.current = Date.now() + SHOWN_MS;
    setMessage({ ...next, number: ++count.current });
  }, []);

  const shown = message ? (
    <Shown
      key={message.number}
      message={message}
      until={until}
      onGone={() => setMessage(null)}
      onUndo={() => {
        const undo = message.undo!;
        setMessage(null);
        undo().catch((error: unknown) => show({ text: messageOf(error) }));
      }}
    />
  ) : null;

  return (
    <Context.Provider value={show}>
      <Place.Provider value={setPlace}>
        {children}
        <p className="visually-hidden" role="status" id={SAID}>
          {message?.text}
        </p>
        {/* A page without a heading of its own has the message at the end. */}
        {place ? createPortal(shown, place) : <div className="toast-place">{shown}</div>}
      </Place.Provider>
    </Context.Provider>
  );
}
