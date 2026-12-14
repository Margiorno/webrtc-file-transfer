import { useState } from "react";
import type { ReceivedFile } from "../../services/WebRtcService";

interface TransferStepProps {
  role: "HOST" | "GUEST";
  receivedFile: ReceivedFile | null;
  onSendFile: (file: File) => void;
}

export function TransferStep({ role, receivedFile, onSendFile }: TransferStepProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  if (role === "HOST") {
    return (
      <div className="space-y-4">
        <input
          type="file"
          onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
          className="block w-full text-sm text-stone-700"
        />
        <button
          onClick={() => selectedFile && onSendFile(selectedFile)}
          disabled={!selectedFile}
          className="w-full py-4 rounded-2xl bg-stone-900 text-stone-50 font-bold disabled:opacity-40 cursor-pointer"
        >
          Send file
        </button>
      </div>
    );
  }

  if (!receivedFile) {
    return (
      <p className="text-center text-sm text-stone-500">
        Waiting for the host to send a file…
      </p>
    );
  }

  return (
    <div className="text-center space-y-3">
      <p className="text-sm text-stone-700">
        {receivedFile.name} ({(receivedFile.size / 1024).toFixed(1)} KB)
      </p>
      <a
        href={receivedFile.url}
        download={receivedFile.name}
        className="inline-block py-3 px-6 rounded-2xl bg-emerald-700 text-white font-bold"
      >
        Download
      </a>
    </div>
  );
}