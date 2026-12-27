"""Runs on the VPS: creates or updates Through the jet / web in Dokploy from ~/through-the-jet/compose.yml. Touches no other service. Started by deploy.sh."""
import json, subprocess, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path

NOTE = "Through the jet, jet.daniel-boll.me. Managed by server/deploy.sh."
PROJECT, NAME = "Through the jet", "web"


def api(route, data=None, **query):
    address = "http://127.0.0.1:3000/api/" + route + ("?" + urllib.parse.urlencode(query) if query else "")
    request = urllib.request.Request(address, json.dumps(data).encode() if data is not None else None,
        {"x-api-key": (Path.home() / ".dokploy-key").read_text().strip(), "Content-Type": "application/json", "Accept": "application/json"})
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=30) as answer:
            raw = answer.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as error:
        raise SystemExit(f"Dokploy {route}: HTTP {error.code} {error.read()[:300].decode(errors='replace')}") from None


def one(items, name):
    found = [item for item in items if item["name"] == name]
    if len(found) > 1:
        raise SystemExit(f"More than one {name} in Dokploy")
    return found[0] if found else None


if not one(api("project.all"), PROJECT):
    api("project.create", {"name": PROJECT, "description": NOTE})
    print("created the project", PROJECT)
place = one(one(api("project.all"), PROJECT)["environments"], "production")
entry = one(place["compose"], NAME) or api("compose.create", {"name": NAME, "appName": "through-the-jet", "description": NOTE,
    "environmentId": place["environmentId"], "composeType": "docker-compose", "sourceType": "raw"})
doc = api("compose.one", composeId=entry["composeId"])
if doc["description"] != NOTE or doc["environmentId"] != place["environmentId"] or doc["composeStatus"] == "running":
    raise SystemExit("Not what this script created, or busy. Have a look at Through the jet / web in Dokploy.")
which = {"composeId": doc["composeId"]}
text = (Path.home() / "through-the-jet/compose.yml").read_text()

before = {item["deploymentId"] for item in api("deployment.allByCompose", **which)}
api("compose.update", {**which, "sourceType": "raw", "composeFile": text, "autoDeploy": False, "randomize": False})
if api("compose.one", **which)["composeFile"].strip() != text.strip():
    raise SystemExit("Dokploy did not keep the configuration")
api("compose.deploy", {**which, "title": "Through the jet", "description": "server/deploy.sh"})


def sh(*command):
    return subprocess.run(command, capture_output=True, text=True).stdout.strip()


for _ in range(90):
    time.sleep(2)
    new = [item for item in api("deployment.allByCompose", **which) if item["deploymentId"] not in before]
    if any(item["status"] == "error" for item in new):
        raise SystemExit("The deployment failed, see its log in Dokploy: Through the jet / web")
    healthy = sh("docker", "ps", "-q", "--filter", f"label=com.docker.compose.project={doc['appName']}", "--filter", "health=healthy")
    if any(item["status"] == "done" for item in new) and healthy:
        print("running as", doc["appName"])
        break
else:
    raise SystemExit("Not up after three minutes. Dokploy works through a queue, so it may still come: see Through the jet / web there")
