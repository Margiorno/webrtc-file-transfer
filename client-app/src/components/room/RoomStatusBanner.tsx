import type { ChannelState } from "../../services/WebRtcService";

interface RoomStatusBannerProps {
  state: "ACTIVE" | "CLOSED";
  channelState?: ChannelState;
  onLeaveRoom: () => void;
}

export function RoomStatusBanner({
  state,
  channelState = "connecting",
  onLeaveRoom,
}: RoomStatusBannerProps) {
  if (state === "ACTIVE") {
    const badge = {
      open: {
        text: "P2P tunnel active",
        style: "bg-emerald-50 border-emerald-200 text-emerald-800",
        dot: "bg-emerald-600",
      },
      connecting: {
        text: "Connecting…",
        style: "bg-amber-50 border-amber-200 text-amber-900",
        dot: "bg-amber-500 animate-pulse",
      },
      closed: {
        text: "Connection lost",
        style: "bg-red-50 border-red-200 text-red-800",
        dot: "bg-red-600",
      },
    }[channelState];

    return (
      <div className="flex justify-center animate-fade-in">
        <span
          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full border text-xs font-semibold ${badge.style}`}
        >
          <span className={`w-2 h-2 rounded-full ${badge.dot}`} />
          {badge.text}
        </span>
      </div>
    );
  }

  return (
    <div className="py-6 text-center space-y-6 animate-fade-in">
      <div className="w-14 h-14 rounded-2xl bg-red-100 text-red-700 flex items-center justify-center mx-auto text-2xl font-bold">
        ✕
      </div>
      <div className="space-y-1">
        <p className="text-xl font-extrabold text-stone-900">Session Closed</p>
        <p className="text-sm text-stone-500">
          The room has been terminated or the connection was declined.
        </p>
      </div>
      <button
        onClick={onLeaveRoom}
        className="w-full py-5 px-6 bg-stone-900 text-stone-50 rounded-2xl text-base font-bold hover:bg-stone-800 transition-all cursor-pointer"
      >
        Return to Lobby
      </button>
    </div>
  );
}
