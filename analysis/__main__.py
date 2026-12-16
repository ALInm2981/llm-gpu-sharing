"""Command line interface for the offline experiment catalogue."""

import argparse
from collections import Counter
import json
import sys

from . import api, catalog, query


def summary():
    """Report catalogue size, date and fingerprint for each node."""
    result = {}
    for node in catalog.NODES:
        cat = catalog.load(node)
        result[node] = {
            "scenarios": len(cat.scenarios),
            "runs": len(cat.runs_by_id),
            "attempts": len(cat.runs),
            "attempt_sources": dict(sorted(Counter(row["source"] for row in cat.runs).items())),
            "req_records": sum(catalog.num(row["req_records"]) for row in cat.runs),
            "req_finished": sum(catalog.num(row["req_finished"]) for row in cat.runs),
            "tenant_levels": len(cat.tenants),
            "data_date": cat.data_date,
            "fingerprint": cat.fingerprint,
        }
    return result


def parse_where(items):
    where = {}
    for item in items:
        key, sep, value = item.partition("=")
        if not sep or not key.strip():
            raise query.SpecError("--where requires KEY=VALUE")
        where[key.strip()] = value.strip()
    return where


def run_query(argument):
    if argument.lstrip().startswith(("{", "[")):
        spec = json.loads(argument)
    else:
        spec = query.load_json(argument)
    if not isinstance(spec, dict) or "groups" not in spec:
        return api.select(spec)

    groups = spec["groups"]
    if not isinstance(groups, list) or not groups:
        raise query.SpecError("a selection needs a nonempty groups list")
    exclusions = spec.get("left_out", [])
    if not isinstance(exclusions, list) or any(
        not isinstance(item, dict)
        or not isinstance(item.get("run_ids"), list)
        or not all(isinstance(run_id, str) for run_id in item["run_ids"])
        or not isinstance(item.get("why"), str)
        or not item["why"]
        for item in exclusions
    ):
        raise query.SpecError("each left_out entry needs a list of run_ids and a reason in why")

    results = []
    for group in groups:
        if not isinstance(group, dict) or not isinstance(group.get("name"), str) or not group["name"]:
            raise query.SpecError("each group needs a name")
        result = query.select(group.get("spec", {}))
        query.apply_left_out(result, exclusions)
        results.append({"name": group["name"], **result.to_json()})
    return {"groups": results}


def main(argv=None):
    parser = argparse.ArgumentParser(description="Query the published GPU-sharing experiment catalogue as JSON.")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("summary", help="catalogue size and provenance per node")

    values_parser = commands.add_parser("values", help="distinct field values with counts")
    values_parser.add_argument("field", nargs="?")
    values_parser.add_argument("--fields", action="store_true", help="list known fields")
    values_parser.add_argument("--node", choices=catalog.NODES)
    values_parser.add_argument("--where", action="append", default=[], metavar="KEY=VALUE")
    values_parser.add_argument("--levels", action="store_true", help="count measured tenant-level rows")

    query_parser = commands.add_parser("query", help="apply a filter spec or grouped selection")
    query_parser.add_argument("spec", help="inline JSON or the path to a JSON file")

    scenario_parser = commands.add_parser("scenario", help="scenario metadata and attempt records")
    scenario_parser.add_argument("scenario_id")

    run_parser = commands.add_parser("run", help="attempt records and tenant-level rows for a run")
    run_parser.add_argument("run_id")
    run_parser.add_argument("--node", choices=catalog.NODES)

    args = parser.parse_args(argv)
    try:
        if args.command == "summary":
            result = summary()
        elif args.command == "values":
            if args.fields:
                result = query.fields()
            elif args.field:
                result = api.values(args.field, node=args.node, where=parse_where(args.where), levels=args.levels)
            else:
                parser.error("values requires a field name or --fields")
        elif args.command == "query":
            result = run_query(args.spec)
        elif args.command == "scenario":
            result = api.scenario(args.scenario_id)
        else:
            result = api.run(args.run_id, args.node)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))

    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
