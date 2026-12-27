"""Print projected views from a demo page, optionally casting one vote."""
import argparse
import json
from http.client import HTTPException
from kkwari_stream import Stream

parser = argparse.ArgumentParser()
parser.add_argument("url", help="http://127.0.0.1:4514/wall")
mode = parser.add_mutually_exclusive_group()
mode.add_argument("--cast", choices=["blue", "coast", "sun"])
mode.add_argument("--take", type=int, help="stop after N view frames")
args = parser.parse_args()
if args.take is not None and args.take < 1:
    parser.error("--take must be positive")

stream = Stream(args.url)
try:
    for event in stream.read():
        print(json.dumps(event, ensure_ascii=False, separators=(",", ":")), flush=True)
        if event["kind"] == "result":
            if event["view"].get("code"):
                raise SystemExit(event["view"]["code"])
            break
        if args.cast and not stream.call:
            stream.send("gallery.cast", {"sku": args.cast})
        elif args.take:
            args.take -= 1
            if not args.take:
                break
except (ValueError, KeyError, EOFError, OSError, HTTPException) as error:
    raise SystemExit("RESULT_UNKNOWN" if stream.pending is not None else str(error))
except KeyboardInterrupt:
    raise SystemExit("RESULT_UNKNOWN" if stream.pending is not None else 0)
finally:
    stream.close()
