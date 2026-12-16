"""Produce the README figure from the same measured rows as the explorer."""
from pathlib import Path

if __package__:
    from .compare_sharing import observations
else:
    from compare_sharing import observations


def figure():
    yield '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 460" role="img" aria-labelledby="title desc">'
    yield '<title id="title">First-token delay as the other tenant gets busier</title>'
    yield ('<desc id="desc">Fixed Granite 4.2 8B tenant, p90 in milliseconds. Two panels show the H100 and A100 '
           'separately. Open symbols mark lower bounds. See explorer/example.csv for all values.</desc>')
    yield '<rect width="1000" height="460" rx="18" fill="#101e39"/>'
    yield '<g font-family="Segoe UI,Arial,sans-serif" fill="#f6f9ff">'
    yield '<text x="36" y="47" font-size="24" font-weight="700">Delay to first token</text>'
    yield '<text x="36" y="73" font-size="15" fill="#c4d4ed">Fixed tenant · 90th percentile (ms) · Granite 4.2 8B × 2</text>'
    modes = [("MPS", "#5ee6c1"), ("time-slicing", "#ffb574")]
    for x, (label, color) in zip((644, 747), modes):
        yield f'<path d="M{x} 40h28" stroke="{color}" stroke-width="3"/>'
        yield f'<text x="{x + 36}" y="45" font-size="16">{label}</text>'
    yield '<text x="644" y="73" font-size="14" fill="#c4d4ed">Open symbols indicate lower bounds</text>'
    for left, gpu, extent in [(86, "H100", 6), (562, "A100", 3)]:
        rows = list(observations(gpu))
        yield f'<text x="{left}" y="119" font-size="20" font-weight="bold">{gpu}</text>'
        yield (f'<text x="{left+76}" y="118" font-size="14" fill="#c4d4ed">'
               f'Fixed rate {rows[0]["rate"]} req/s</text>')
        for tick in range(0, 1001, 200):
            y = 370 - tick * 0.22
            yield f'<path d="M{left} {y}h386" stroke="#364865"/>'
            yield f'<text x="{left-12}" y="{y+5}" font-size="14" text-anchor="end" fill="#c4d4ed">{tick}</text>'
        for tick in range(7):
            yield (f'<text x="{left+tick*386/6}" y="394" text-anchor="middle" font-size="14" '
                   f'fill="#c4d4ed">{tick*extent/6:g}</text>')
        yield (f'<text x="{left+193}" y="430" font-size="15" text-anchor="middle">'
               'Neighbour offered rate (requests/s)</text>')
        for label, color in modes:
            pts = sorted((left + 386 * float(r["neighbour_rate"]) / extent,
                          370 - 0.22 * float(r["ttft_p90_ms"]), r["ttft_p90_lb"])
                         for r in rows if r["setting"] == label)
            coords = " ".join(f"{x:.2f},{y:.2f}" for x, y, _ in pts)
            yield f'<polyline points="{coords}" fill="none" stroke="{color}" stroke-width="2.5"/>'
            for x, y, bound in pts:
                fill = "#101e39" if bound == "1" else color
                shape = (f'circle cx="{x:.2f}" cy="{y:.2f}" r="4"' if label == "MPS" else
                         f'rect x="{x-4:.2f}" y="{y-4:.2f}" width="8" height="8"')
                yield f'<{shape} stroke="{color}" stroke-width="2" fill="{fill}"/>'
    yield '</g></svg>'


if __name__ == "__main__":
    dest = Path(__file__).resolve().parents[1] / "docs/c1.svg"
    dest.write_bytes(("\n".join(figure()) + "\n").encode("utf8"))
