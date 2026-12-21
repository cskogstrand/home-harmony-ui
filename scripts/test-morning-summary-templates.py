"""Render the actual automation templates offline; requires Jinja2 and PyYAML."""

from ast import literal_eval
import json
from pathlib import Path
import re

from jinja2 import StrictUndefined, UndefinedError
from jinja2.sandbox import ImmutableSandboxedEnvironment
import yaml


automation = yaml.safe_load(
    (Path(__file__).resolve().parents[1] / "examples/home-assistant/morning-summary.yaml").read_text()
)
actions = automation["actions"]
generate_index = next(i for i, action in enumerate(actions) if action.get("action") == "ai_task.generate_data")
generate = actions[generate_index]
guard = actions[generate_index + 1]
assert guard["then"][0]["error"] is True
assert "notification_message" in actions[generate_index + 2]["variables"]

env = ImmutableSandboxedEnvironment(undefined=StrictUndefined)
env.filters["regex_replace"] = lambda value, pattern, replacement: re.sub(pattern, replacement, value)
structure = env.from_string(generate["data"]["structure"])
invalid = env.from_string(guard["if"][0]["value_template"])
message = env.from_string(actions[generate_index + 2]["variables"]["notification_message"])

# Fictional groups and activities; no household data belongs in these fixtures.
groups = [{"name": name, "emoji": emoji} for name, emoji in [
    ("Felles", "🏡"), ("Person A", "🧑"), ("Person B", "🧑"), ("Person C", "🧒"),
]]
groups[2]["timetable_member"] = "home|person.example_second"
groups[3]["timetable_member"] = "home|person.example_first"

owner_guard = next(action for action in actions if action.get("then", [{}])[0].get("stop", "").startswith("Each enabled timetable"))
assert owner_guard["then"][0]["error"] is True
owner_invalid = env.from_string(owner_guard["if"][0]["value_template"])
page_template = env.from_string(next(action["variables"]["timetable_pages"] for action in actions if "timetable_pages" in action.get("variables", {})))
timetables = [
    {"member": groups[3]["timetable_member"], "enabled": True, "pages": [
        "/api/timetables/example/1-dark.svg", "https://school.example/notices.png", "https://school.example/homework.png",
    ]},
    {"member": groups[2]["timetable_member"], "enabled": True, "pages": ["https://school.example/other-child.png"]},
    {"member": "unmapped-disabled", "enabled": False, "pages": ["https://school.example/disabled.png"]},
    {"member": "unmapped-empty", "enabled": True, "pages": []},
]
page_context = {"summary_groups": groups, "timetable_response": {
    "content": {"timetables": timetables}, "dashboard_origin": "https://dashboard.example",
}}
timetables[0]["downloads"] = [
    "/api/timetables/example/1.png?expires=1800000600&sig=" + "a" * 64,
    "https://school.example/notices.png?version=2",
    "https://school.example/homework.png",
]
timetables[1]["downloads"] = timetables[1]["pages"]
assert literal_eval(owner_invalid.render(**page_context).strip()) is False
pages = literal_eval(page_template.render(**page_context).strip())
assert [page["group"] for page in pages] == ["Person C", "Person C", "Person C", "Person B"]
assert [page["page"] for page in pages] == [1, 2, 3, 1]
assert [page["filename"] for page in pages] == ["1.png", "2.png", "3.png", "4.png"]
assert pages[0]["url"] == "https://dashboard.example" + timetables[0]["downloads"][0]
assert pages[1]["url"] == timetables[0]["downloads"][1]
assert [page["mime"] for page in pages] == ["image/png"] * 4
downloads = timetables[0].pop("downloads")
try:
    page_template.render(**page_context)
    raise AssertionError("A listing without downloads must not fall back to page URLs")
except UndefinedError:
    pass
finally:
    timetables[0]["downloads"] = downloads
download_action = next(action["repeat"] for action in actions if action.get("repeat", {}).get("for_each") == "{{ timetable_pages }}")
assert download_action["sequence"][0]["action"] == "downloader.download_file"
assert download_action["sequence"][0]["data"]["url"] == "{{ repeat.item.url }}"
attachment_template = env.from_string(next(action["variables"]["timetable_attachments"] for action in actions if "timetable_attachments" in action.get("variables", {})))
attachments = literal_eval(attachment_template.render(timetable_pages=pages, download_run="example_run").strip())
assert [item["media_content_id"] for item in attachments] == [
    "media-source://media_source/local/morning-summary/example_run/" + page["filename"] for page in pages
]
for wrong_groups in [
    groups[:3],
    [*groups, {"name": "Duplicate", "timetable_member": groups[3]["timetable_member"]}],
    [{**groups[0], "timetable_member": groups[3]["timetable_member"]}, *groups[1:3]],
]:
    assert literal_eval(owner_invalid.render(**{**page_context, "summary_groups": wrong_groups}).strip()) is True

# The rink calendar is an Infoskjermen calendar post; today's entries for the team are read as text.
env.filters["regex_findall"] = lambda value, pattern, ignorecase=False: re.findall(pattern, value, re.I if ignorecase else 0)
env.filters["regex_replace"] = lambda value, pattern="", replacement="", ignorecase=False: re.sub(pattern, replacement, value, flags=re.I if ignorecase else 0)
env.globals["none"] = None
locker_variables = next(action for action in actions if "locker_room_times" in action.get("variables", {}) and "locker_room" in action["variables"])
assert locker_variables["variables"]["locker_room"] == "{{ timetable_response.locker_room_schedule }}"
assert locker_variables["variables"]["locker_room_times"] is None
locker_guard = actions[actions.index(locker_variables) + 1]
assert locker_guard["then"][0]["error"] is True
locker_invalid = env.from_string(locker_guard["if"][0]["value_template"])
fetch = actions[actions.index(locker_variables) + 2]["then"]
assert fetch[0]["action"] == "rest_command.locker_room_schedule_page" and fetch[0]["continue_on_error"] is True
times_template = env.from_string(fetch[1]["variables"]["locker_room_times"])
board = {"url": "https://board.example/remote/boards/EXAMPLE/posts/1", "team": "Lag 7", "group": "Person C"}
for setting, wrong in [
    ({**board, "url": ""}, False), (board, False), ({**board, "team": ""}, True),
    ({**board, "group": "Felles"}, True), ({**board, "group": "Unknown"}, True), (None, True),
]:
    assert literal_eval(locker_invalid.render(locker_room=setting, summary_groups=groups).strip()) is wrong

def entry(time, summary, all_day="false"):
    time_label = f'<label class="time">{time}</label>' if time else ""
    return (f'<li data-all-day="{all_day}" style=""><div class="color-circle"></div><div class="text-container">'
            f'{time_label}\n<p class="summary">{summary}</p></div></li>')
def calendar(*days):
    body = "".join(f'<div class="date-title"><label class="text-sm">{label}</label></div>' + "".join(items) for label, items in days)
    return (f'<html><body><nav><label>Lag 7 (gard 9)</label></nav><main><div class="card detailed calendar " data-post-type="calendar">'
            f'<ul class="padded ">{body}</ul></div></main></body></html>')
html = calendar(
    ("I dag", [
        entry("10:00 - 10:50", "Lag 7  Foreldrekamp (gard 2&amp;1)"),
        entry("11:00 - 11:50", "JLag 7 (gard 4)"),
        entry("12:00 - 13:00", "Lag 71 (gard 5)"),
        entry("15:00 - 16:20", "lag 7 (Gard 1)"),
        entry("", "Lag 7 cup", all_day="true"),
        entry("17:00 - 18:20", "Lag 8 (gard 2)"),
    ]),
    ("I morgen", [entry("09:00 - 10:00", "Lag 7 (gard 3)")]),
)
def times(page=None, setting=board):
    context = {"locker_room": setting} | ({} if page is None else {"locker_room_page": page})
    return literal_eval(times_template.render(**context).strip())
assert times({"status": 200, "content": html}) == [
    {"time": "10:00–10:50", "summary": "Lag 7  Foreldrekamp (gard 2&1)", "locker_room": "2 og 1"},
    {"time": "15:00–16:20", "summary": "lag 7 (Gard 1)", "locker_room": "1"},
    {"time": "hele dagen", "summary": "Lag 7 cup", "locker_room": ""},
]
assert times({"status": 200, "content": calendar(("I dag", [entry("17:00 - 18:20", "Lag 8 (gard 2)")]))}) == []
assert times({"status": 200, "content": calendar(("I morgen", [entry("09:00 - 10:00", "Lag 7 (gard 3)")]))}) == []
# An unreachable or unexpected page is unknown, not "no ice time today".
for page in [None, {"status": 503, "content": html}, {"status": 200, "content": {"json": True}},
             {"status": 200, "content": html.replace('data-post-type="calendar"', 'data-post-type="image"')},
             {"status": 200, "content": "<html><body>Not found</body></html>"}]:
    assert times(page) is None
assert generate["data"]["attachments"] == "{{ timetable_attachments }}"
env.filters["to_json"] = lambda value: json.dumps(value, ensure_ascii=False)
prompt = env.from_string(generate["data"]["instructions"][generate["data"]["instructions"].index("{% if locker_room.url"):generate["data"]["instructions"].index("Husk: Hold")])
def rendered_prompt(found, setting=board):
    return " ".join(prompt.render(locker_room=setting, locker_room_times=found).split())
assert "kunne ikke leses" in rendered_prompt(None)
assert "ingen istid for laget i dag" in rendered_prompt([])
found = times({"status": 200, "content": html})
assert '"locker_room": "2 og 1"' in rendered_prompt(found) and "Ikke legg til nye aktiviteter" in rendered_prompt(found)
assert rendered_prompt(None, {**board, "url": ""}) == ""

fields = literal_eval(structure.render(summary_groups=groups).strip())
assert list(fields) == [group["name"] for group in groups]
assert all(field["required"] is True and "text" in field["selector"] for field in fields.values())

empty = {group["name"]: "" for group in groups}
data = {**empty, "Felles": "Heldagsoppgave.\n\nHusk eksempelutstyr.", "Person C": (
    "Eksempelaktivitet 15:10–16:20 (Oppmøte senest 15:10)\n\n"
    "Turinfo: Eksempeltur.\nHusk regntøy og refleks."
)}
context = {"summary_groups": groups, "daily_summary": {"data": data}, "daily_reminder": ""}
assert literal_eval(invalid.render(**context).strip()) is False
assert message.render(**context) == (
    "🏡 Felles: Heldagsoppgave. Husk eksempelutstyr.\n\n"
    "🧒 Person C: Eksempelaktivitet 15:10–16:20 (Oppmøte senest 15:10) "
    "Turinfo: Eksempeltur. Husk regntøy og refleks."
)

for bad in [None, "Felles: plain text", [], {}, {**data, "Unknown": "Extra group"},
            {**empty, "Person A": None}, {**empty, "Person A": 123},
            {**empty, "Person A": ["Nested text"]},
            {**empty, "Person A": {"text": "Nested text"}},
            {"Felles": "", "Person A": "", "Person B": "", "Unknown": ""}]:
    assert literal_eval(invalid.render(**{**context, "daily_summary": {"data": bad}}).strip()) is True

context["daily_summary"] = {"data": empty}
assert message.render(**context) == ""
context["daily_reminder"] = "Fast eksempelpåminnelse."
assert message.render(**context) == "🏡 Felles: Fast eksempelpåminnelse."
context["daily_summary"] = {"data": {**empty, "Felles": context["daily_reminder"]}}
assert message.render(**context) == "🏡 Felles: Fast eksempelpåminnelse."

for shared_text in [
    "Fast eksempelpåminnelse. Annen beskjed.",
    "Annen beskjed. Fast eksempelpåminnelse.",
    "Første beskjed. Fast\n  eksempelpåminnelse. Siste beskjed.",
]:
    context["daily_summary"] = {"data": {**empty, "Felles": shared_text}}
    rendered = message.render(**context)
    assert rendered.count(context["daily_reminder"]) == 1
    assert rendered == "🏡 Felles: " + " ".join(shared_text.split())

long_text = "Eksempeldetalj. " * 30 + "Avtale 19:25–20:10."
context["daily_summary"] = {"data": {**empty, "Person C": long_text}}
rendered = message.render(**context)
assert len(rendered) > 350 and rendered.endswith(long_text)
assert rendered.startswith("🏡 Felles: Fast eksempelpåminnelse.\n\n🧒 Person C:")
print("Morning summary templates pass: structured groups, multiline text, empty groups, reminders, times and invalid responses.")


class VoiceLoader(yaml.SafeLoader):
    pass


VoiceLoader.add_constructor("!secret", lambda loader, node: loader.construct_scalar(node))
voice = yaml.load(
    (Path(__file__).resolve().parents[1] / "examples/home-assistant/morning-summary-voice.yaml").read_text(),
    Loader=VoiceLoader,
)["morning_summary_voice"]["sequence"]
source = env.from_string(voice[0]["variables"]["summary_entity"])
assert source.render() == "sensor.afterglow_morning_summary"
assert source.render(summary_entity="sensor.example") == "sensor.example"
spoken_source = env.from_string(voice[1]["variables"]["summary"])
entries = [
    {"key": "example_second", "name": "Person B", "emoji": "🧒", "text": "First line.\nSecond line."},
    {"key": "example_first", "name": "Person A", "emoji": "🧑", "text": "Another message."},
]
attributes = {"messages": entries, "message": "Legacy block."}


def state_attr(entity_id, attribute):
    assert entity_id == "sensor.example"
    return attributes.get(attribute)


def render_voice():
    return spoken_source.render(summary_entity="sensor.example", state_attr=state_attr).strip()


assert render_voice() == "Person B: First line.\nSecond line.\n\nPerson A: Another message."
attributes["messages"] = [None, 42, {}, {**entries[0], "text": " "}, *entries]
assert render_voice() == "Person B: First line.\nSecond line.\n\nPerson A: Another message."
for invalid_messages in [None, [], "[]", {}, [None, {"text": "Invalid entry"}]]:
    attributes["messages"] = invalid_messages
    assert render_voice() == "Legacy block."
print("Voice source templates pass: selected/default sensor, ordered messages, malformed entries and legacy fallback.")


# The locker-room label sensor reads the same Infoskjermen calendar post into {start, end, label} entries for the dashboard.
class SecretLoader(yaml.SafeLoader):
    pass


SecretLoader.add_constructor("!secret", lambda loader, node: loader.construct_scalar(node))
label_template = yaml.load(
    (Path(__file__).resolve().parents[1] / "examples/home-assistant/locker-room-labels.yaml").read_text(), Loader=SecretLoader,
)["template"][0]
assert label_template["actions"][0]["variables"]["board"] == "home_harmony_locker_room_schedule"
fetch_action = label_template["actions"][1]
assert fetch_action["action"] == "rest_command.locker_room_schedule_page" and fetch_action["continue_on_error"] is True
entries_template = env.from_string(label_template["actions"][2]["variables"]["locker_room_entries"])
today_at = lambda value: f"2026-12-19T{int(value.split(':')[0]):02d}:{value.split(':')[1]}:00+01:00"
label_html = calendar(
    ("I dag", [entry("10:00 - 10:50", "Lag 7  Foreldrekamp (gard 2&amp;1)"), entry("9:00 - 9:45", "Lag 7 (gard 3)"),
               entry("11:00 - 11:50", "JLag 7 (gard 4)"), entry("15:00 - 16:20", "Lag 7 uten garderobe"),
               entry("", "Lag 7 (gard 5)", all_day="true")]),
    ("I morgen", [entry("09:00 - 10:00", "Lag 7 (gard 6)")]),
)
def label_entries(page):
    context = {"board": board, "today_at": lambda value: type("T", (), {"isoformat": lambda self: today_at(value)})()}
    return literal_eval(entries_template.render(**context, **({} if page is None else {"locker_room_page": page})).strip())
assert label_entries({"status": 200, "content": label_html}) == [
    {"start": "2026-12-19T10:00:00+01:00", "end": "2026-12-19T10:50:00+01:00", "label": "Garderobe 2 og 1"},
    {"start": "2026-12-19T09:00:00+01:00", "end": "2026-12-19T09:45:00+01:00", "label": "Garderobe 3"},
]
for page in [None, {"status": 500, "content": label_html}, {"status": 200, "content": "<main>Not a calendar</main>"}]:
    assert label_entries(page) is None
sensor = label_template["sensor"][0]
assert sensor["default_entity_id"] == "sensor.afterglow_locker_rooms"
keep = env.from_string(sensor["attributes"]["entries"])
kept = [{"start": "x", "end": "y", "label": "Garderobe 1"}]
this = type("This", (), {"attributes": {"entries": kept}, "state": "2026-12-19"})()
assert keep.render(locker_room_entries=None, this=this) == str(kept), "A failed read keeps the earlier entries"
assert keep.render(locker_room_entries=[], this=this) == "[]"
print("Locker-room label sensor templates pass: today's team entries, locker rooms and failed reads.")
