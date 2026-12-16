# Contributing

For a data issue, give the repository revision, GPU, scenario and run IDs, attempt, level and tenant. Include the expected and observed values, the query or explorer link, and any relevant checks or raw file paths.

For a proposed analysis, include the filter, exclusions, metric and aggregation grain. Use measured rates and report how many runs, levels or requests contribute. Put new scripts and outputs outside the released data directories.

Use Python 3.10+ and prefer the standard library. Run `python verify.py` and `python -m unittest discover -s tests` from the repository root. For explorer changes, serve the checkout with `python -m http.server 8765 --bind 127.0.0.1` and exercise the affected view and exports.
