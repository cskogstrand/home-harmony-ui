"""Render the actual automation templates offline; requires Jinja2 and PyYAML."""

from ast import literal_eval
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
assert generate["data"]["attachments"] == "{{ summary_attachments }}"
for wrong_groups in [
    groups[:3],
    [*groups, {"name": "Duplicate", "timetable_member": groups[3]["timetable_member"]}],
    [{**groups[0], "timetable_member": groups[3]["timetable_member"]}, *groups[1:3]],
]:
    assert literal_eval(owner_invalid.render(**{**page_context, "summary_groups": wrong_groups}).strip()) is True

# The rink schedule is an Infoskjermen post page; its picture must be found and attached.
env.filters["regex_findall"] = lambda value, pattern: re.findall(pattern, value)
locker_variables = next(action for action in actions if "locker_room_image" in action.get("variables", {}) and "locker_room" in action["variables"])
assert locker_variables["variables"]["locker_room"] == "{{ timetable_response.locker_room_schedule }}"
locker_guard = actions[actions.index(locker_variables) + 1]
assert locker_guard["then"][0]["error"] is True
locker_invalid = env.from_string(locker_guard["if"][0]["value_template"])
fetch = actions[actions.index(locker_variables) + 2]["then"]
assert fetch[0]["action"] == "rest_command.locker_room_schedule_page" and fetch[0]["continue_on_error"] is True
image_template = env.from_string(fetch[1]["variables"]["locker_room_image"])
board = {"url": "https://board.example/remote/boards/EXAMPLE/posts/1", "team": "Lag A", "group": "Person C"}
for setting, wrong in [
    ({**board, "url": ""}, False), (board, False), ({**board, "team": ""}, True),
    ({**board, "group": "Felles"}, True), ({**board, "group": "Unknown"}, True), (None, True),
]:
    assert literal_eval(locker_invalid.render(locker_room=setting, summary_groups=groups).strip()) is wrong
html = (
    '<html><head><link rel="icon" href="/favicon.png"></head><body><nav><img src="//cdn.example/icon.svg"></nav>'
    '<main><div class="image-container"><img loading="lazy" src="/images/lib/example.png?v=1&amp;x=2" alt=""></div></main></body></html>'
)
def image(page=None, setting=board):
    context = {"locker_room": setting} | ({} if page is None else {"locker_room_page": page})
    return literal_eval(image_template.render(**context).strip())
assert image({"status": 200, "content": html}) == {
    "url": "https://board.example/images/lib/example.png?v=1&x=2", "mime": "image/png", "filename": "garderober.png",
}
assert image({"status": 200, "content": html.replace('src="/images', 'src="//cdn.example/images').replace(".png?", ".jpg?")})["url"] == (
    "https://cdn.example/images/lib/example.jpg?v=1&x=2"
)
for page in [None, {"status": 404, "content": html}, {"status": 200, "content": {"json": True}},
             {"status": 200, "content": "<main><p>No picture</p></main>"},
             {"status": 200, "content": html.replace(".png?", ".svg?")},
             {"status": 200, "content": html.replace('src="/images', 'src="http://board.example/images')}]:
    assert image(page) == {}
attachments_template = env.from_string(next(action["variables"]["summary_attachments"] for action in actions if "summary_attachments" in action.get("variables", {})))
found = image({"status": 200, "content": html})
def summary_attachments(downloaded):
    return literal_eval(attachments_template.render(
        timetable_attachments=attachments, locker_room_image=found, locker_room_downloaded=downloaded, download_run="example_run",
    ).strip())
assert summary_attachments(True) == [
    *attachments, {"media_content_id": "media-source://media_source/local/morning-summary/example_run/garderober.png", "media_content_type": "image/png"},
]
# A download that failed, hung or never reported completion only loses the locker room.
assert summary_attachments(False) == attachments
download_step = next(action for action in actions if action.get("then", [{}])[0].get("parallel"))
assert actions[actions.index(download_step) - 1]["variables"] == {"locker_room_downloaded": False}
waiting, starting = download_step["then"][0]["parallel"]
wait = waiting["sequence"][0]
assert wait["continue_on_timeout"] is True and wait["timeout"] <= 60
assert [trigger["event_type"] for trigger in wait["wait_for_trigger"]] == ["downloader_download_completed", "downloader_download_failed"]
assert all(trigger["event_data"] == {"url": "{{ locker_room_image.url }}", "filename": "{{ locker_room_image.filename }}"} for trigger in wait["wait_for_trigger"])
downloaded = env.from_string(waiting["sequence"][1]["variables"]["locker_room_downloaded"])
for trigger, expected in [(None, "False"), ({"event": {"event_type": "downloader_download_failed"}}, "False"),
                          ({"event": {"event_type": "downloader_download_completed"}}, "True")]:
    assert downloaded.render(wait={"trigger": trigger}).strip() == expected
assert starting["action"] == "script.turn_on", "The download must not block or fail the summary"
assert starting["target"]["entity_id"] == "script.locker_room_schedule_download"
assert starting["data"]["variables"]["filename"] == "{{ locker_room_image.filename }}"
assert "{% if locker_room_downloaded %}" in generate["data"]["instructions"]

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
