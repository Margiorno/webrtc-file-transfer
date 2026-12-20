import csv
import sys
from collections import defaultdict

import matplotlib.pyplot as plt

src = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else src.rsplit(".", 1)[0] + ".png"

runs = defaultdict(list)
with open(src, encoding="utf-8-sig") as f:
    for row in csv.DictReader(f, delimiter=";"):
        if row["przepustowosc_MB_s"]:
            runs[int(row["fragment_KB"])].append(float(row["przepustowosc_MB_s"].replace(",", ".")))

sizes = sorted(runs)
labels = [f"{kb} KB" for kb in sizes]
averages = [sum(runs[kb]) / len(runs[kb]) for kb in sizes]

fig, ax = plt.subplots(figsize=(8, 4.2), dpi=200)
bars = ax.bar(labels, averages, color="#1f4e79", width=0.6)

for i, kb in enumerate(sizes):
    ax.scatter([i] * len(runs[kb]), runs[kb], color="#c55a11", s=14, zorder=3,
               label="pojedyncza próba" if i == 0 else None)

for bar, avg in zip(bars, averages):
    ax.text(bar.get_x() + bar.get_width() / 2, avg + 0.04,
            f"{avg:.2f}".replace(".", ","), ha="center", fontsize=9)

ax.set_xlabel("Rozmiar fragmentu")
ax.set_ylabel("Przepustowość [MB/s]")
ax.set_ylim(0, max(averages) * 1.2)
ax.grid(axis="y", alpha=0.3)
ax.legend(loc="lower right")

fig.tight_layout()
fig.savefig(out)
print("Zapisano", out)
for kb, avg in zip(sizes, averages):
    print(f"{kb} KB: średnio {avg:.2f} MB/s z {len(runs[kb])} prób")
