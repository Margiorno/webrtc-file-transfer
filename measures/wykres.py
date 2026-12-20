import csv
import sys

import matplotlib.pyplot as plt

src = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else src.rsplit(".", 1)[0] + ".png"


def num(s):
    return float(s.replace(",", "."))


with open(src, encoding="utf-8-sig") as f:
    rows = list(csv.DictReader(f, delimiter=";"))

click = next(num(r["czas_s"]) for r in rows if "Send file" in r["zdarzenie"])
done = next((num(r["czas_s"]) for r in rows if "file received" in r["zdarzenie"]), None)

t = [num(r["czas_s"]) - click for r in rows]
host = [num(r["nadawca_razem_MB"]) for r in rows]
guest = [num(r["odbiorca_razem_MB"]) for r in rows]

fig, ax = plt.subplots(figsize=(9, 4.8), dpi=200)
ax.plot(t, host, label="Nadawca", color="#1f4e79", lw=1.6)
ax.plot(t, guest, label="Odbiorca", color="#c55a11", lw=1.6)

ax.axvline(0, color="gray", ls="--", lw=0.8)
if done is not None:
    ax.axvline(done - click, color="gray", ls="--", lw=0.8)

ax.set_xlabel("Czas od kliknięcia „Send file” [s]")
ax.set_ylabel("Pamięć karty [MB]")
ax.set_xlim(min(t), max(t))
ax.set_ylim(0, max(max(host), max(guest)) * 1.1)
ax.grid(alpha=0.3)
ax.legend(loc="lower right")

fig.tight_layout()
fig.savefig(out)
print("Zapisano", out)
