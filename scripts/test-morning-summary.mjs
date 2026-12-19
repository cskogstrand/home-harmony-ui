import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import yaml from "js-yaml";

const readExample = name => readFileSync(new URL(`../examples/home-assistant/${name}`, import.meta.url), "utf8");

// The automation UI uses ordinary YAML parsing and rejects HA-specific tags.
const automation = yaml.load(readExample("morning-summary.yaml"));
const exampleSecrets = yaml.load(readExample("morning-summary-secrets.example.yaml"));
const secrets = new Set();
const schema = yaml.DEFAULT_SCHEMA.extend([
  new yaml.Type("!secret", { kind: "scalar", construct(name) {
    secrets.add(name);
    assert.ok(Object.hasOwn(exampleSecrets, name), `Missing example secret: ${name}`);
    return exampleSecrets[name];
  } }),
]);
const config = yaml.load(readExample("morning-summary-config.yaml"), { schema });
const call = automation.actions.find(action => action.action?.startsWith("script."));
assert.ok(config["script morning_summary"][call.action.slice("script.".length)], "The automation must call the file-loaded script");
const trigger = config["automation morning_summary_trigger"][0];
assert.equal(trigger.triggers[0].entity_id, exampleSecrets.home_harmony_morning_scene);
assert.equal(trigger.actions[0].event, automation.triggers[0].event_type);
const publicationIndex = automation.actions.findIndex(action => action.event === "home_harmony_morning_summary_ready");
const publication = automation.actions[publicationIndex];
const notificationIndex = automation.actions.findIndex(action => action.action === "{{ timetable_response.main_notify_device }}");
assert.ok(publicationIndex >= 0 && publicationIndex < notificationIndex, "Save the summary before attempting phone delivery");
assert.equal(publication.event_data.message, automation.actions[notificationIndex].data.message);
assert.equal(publication.event_data.date, "{{ day_start[:10] }}");
const summaryTemplate = config.template.find(template => template.triggers[0].event_type === publication.event);
assert.equal(summaryTemplate.sensor[0].default_entity_id, "sensor.afterglow_morning_summary");
assert.equal(summaryTemplate.sensor[0].state, "{{ trigger.event.data.date }}");
assert.equal(summaryTemplate.sensor[0].attributes.message, "{{ trigger.event.data.message }}");
assert.equal(summaryTemplate.sensor[0].attributes.generated_at, "{{ now().isoformat() }}");
const settings = config["script morning_summary"].family_timetables.sequence.find(action => action.variables)?.variables.result;
const timetableScript = config["script morning_summary"].family_timetables;
const timetableCommand = config.rest_command.family_timetables;
assert.equal(timetableCommand.url, `${exampleSecrets.home_harmony_dashboard_origin}/api/timetables`);
assert.deepEqual(timetableCommand.headers, { "X-Home-Harmony-Key": exampleSecrets.home_harmony_timetable_api_key });
assert.equal(timetableScript.sequence[0].action, "rest_command.family_timetables");
assert.equal(timetableScript.sequence[0].data, undefined, "Keep credentials out of traced service-call data");
assert.ok(!JSON.stringify(timetableScript).includes(exampleSecrets.home_harmony_timetable_api_key), "Do not put the key in script variables or responses");
assert.equal(settings.ai_task_entity, exampleSecrets.main_ai_task_entity);
assert.deepEqual(settings.summary_groups, exampleSecrets.home_harmony_summary_groups);
assert.deepEqual(settings.weekly_reminders, exampleSecrets.home_harmony_weekly_reminders);
assert.equal(settings.calendar_prefix, exampleSecrets.home_harmony_calendar_prefix);
assert.ok(settings.summary_groups.length > 0);
assert.equal(new Set(settings.summary_groups.map(group => group.name)).size, settings.summary_groups.length);
for (const group of settings.summary_groups) {
  assert.ok(group.name.trim() && !/[:\r\n]/.test(group.name));
  assert.ok(group.emoji.trim());
}
// Personal values must be fixtures in the secrets example, never part of the logic.
const genericFiles = readExample("morning-summary.yaml") + readExample("morning-summary-config.yaml");
for (const value of [
  ...settings.summary_groups.slice(1).map(group => group.name),
  ...settings.summary_groups.map(group => group.timetable_member).filter(Boolean),
  ...Object.values(settings.weekly_reminders),
  exampleSecrets.home_harmony_morning_scene,
  settings.calendar_prefix,
  settings.locker_room_schedule.team,
]) {
  assert.ok(!genericFiles.includes(value), `Personal setting leaked into generic YAML: ${value}`);
}
assert.equal(automation.initial_state, false);
assert.equal(settings.locker_room_schedule.url, "", "The locker-room schedule stays off until a household adds its own post");
assert.ok(settings.summary_groups.slice(1).some(group => group.name === settings.locker_room_schedule.group));
assert.equal(config.rest_command.locker_room_schedule_page.url, "{{ url }}");
const lockerDownload = config["script morning_summary"].locker_room_schedule_download;
assert.equal(lockerDownload.mode, "parallel");
assert.equal(lockerDownload.sequence[0].action, "downloader.download_file");
assert.equal(JSON.stringify(automation.actions).match(/downloader\.download_file/g)?.length, 1, "Only timetable pages download inside the summary run");
const boardFetch = JSON.stringify(automation.actions).match(/rest_command\.locker_room_schedule_page/g);
assert.equal(boardFetch?.length, 1);
assert.equal(automation.actions.find(action => action.action === "ai_task.generate_data").data.attachments, "{{ summary_attachments }}");

// Guard the time-preservation instructions; model compliance still needs a live run.
const summaryInstructions = automation.actions.find(action => action.action === "ai_task.generate_data").data.instructions.replace(/\s+/g, " ");
assert.match(summaryInstructions, /Ta med alle kalenderhendelser som har klokkeslett, også rutinemessige/);
assert.match(summaryInstructions, /Behold starttid og sluttid fra start\/end samt eksplisitte oppmøtetider/);
assert.match(summaryInstructions, /Heldagshendelser med bare dato skal ikke få oppdiktede klokkeslett/);
assert.match(summaryInstructions, /Tegnbudsjettet er veiledende/);
assert.doesNotMatch(summaryInstructions, /Utelat rutinemessig oppmøte/);
assert.match(summaryInstructions, /Skole og barnehage: Ta bare med praktiske beskjeder og avvik/);
assert.match(summaryInstructions, /ukebeskjedene på alle vedlagte sider/);
assert.match(summaryInstructions, /«Reflekskonkurranse», «refleks-konkurranse» og «refleksaksjon».*skal bli en konkret påminnelse om å bruke refleks under riktig barn/);
assert.match(summaryInstructions, /konkurransen er avsluttet, avlyst eller først gjelder senere/);
assert.match(summaryInstructions, /Utelat vanlige fag, timeintervaller, ordinær skoleslutt/);
assert.match(summaryInstructions, /«gard N» betyr garderobe N/);
assert.match(summaryInstructions, /Bruk den bare hvis ukens datoer i bildet omfatter dagens dato/);
assert.match(summaryInstructions, /skriv «garderobe ukjent» ved en ishendelse for laget og ikke gjett/);
assert.match(summaryInstructions, /Ikke legg til nye aktiviteter fra ukeplanen/);
assert.doesNotMatch(summaryInstructions, /Ta med minst én konkret opplysning|Timeplanen SKAL være representert/);
assert.doesNotMatch(summaryInstructions, /{{\s*daily_reminder\s*}}/, "Keep automatically inserted reminders out of the AI prompt");
const notificationTemplate = automation.actions.find(action => action.variables?.notification_message).variables.notification_message;
assert.doesNotMatch(notificationTemplate, /\btruncate\s*\(/, "Formatting must not cut off calendar times at the end of a long summary");

// Keep the standalone voice script wired to the published sensor and AI response.
const voiceScripts = yaml.load(readExample("morning-summary-voice.yaml"), { schema });
assert.deepEqual([...secrets].sort(), Object.keys(exampleSecrets).sort());
assert.deepEqual(Object.keys(voiceScripts), ["morning_summary_voice"], "scripts.yaml needs a script ID above variables/sequence, or HA treats settings as scripts");
const voice = voiceScripts.morning_summary_voice;
assert.equal(voice.fields.summary_entity.required, false);
assert.equal(voice.fields.summary_entity.selector.entity.domain, "sensor");
assert.ok(Array.isArray(voice.sequence), "The named script must contain its action sequence");
assert.equal(voice.variables.ai_task_entity, exampleSecrets.main_ai_task_entity);
assert.equal(voice.variables.speaker_entity, exampleSecrets.main_announcement_speaker);
assert.equal(voice.mode, "single");
assert.ok(!voice.triggers, "Installing the voice script must not schedule playback");
const source = voice.sequence[1].variables;
const sensorId = summaryTemplate.sensor[0].default_entity_id;
assert.equal(voice.sequence[0].variables.summary_entity, `{{ summary_entity | default('${sensorId}') }}`);
assert.match(source.summary, /state_attr\(summary_entity, 'message'\)/);
assert.match(source.summary, /state_attr\(summary_entity, 'messages'\)/);
assert.equal(source.summary_date, "{{ states(summary_entity) }}");
const generateIndex = voice.sequence.findIndex(action => action.action === "ai_task.generate_data");
const speakIndex = voice.sequence.findIndex(action => action.action === "tts.speak");
const voiceInstructions = voice.sequence[generateIndex].data.instructions.replace(/\s+/g, " ");
for (const instructions of [summaryInstructions, voiceInstructions]) {
  assert.match(instructions, /«Til og fra skolen» skal bli «Husk refleks til og fra skolen»/);
  assert.match(instructions, /Bare når verken tidspunkt eller retning er oppgitt/);
}
assert.ok(generateIndex > 1 && speakIndex > generateIndex);
assert.equal(voice.sequence[2].then[0].error, true, "Reject missing/stale source before generation");
assert.equal(voice.sequence[speakIndex - 1].then[0].error, true, "Reject invalid AI output before playback");
assert.equal(voice.variables.tts_entity, "tts.home_assistant_cloud");
assert.equal(voice.sequence[speakIndex].target.entity_id, "{{ tts_entity }}");
assert.equal(voice.sequence[speakIndex].data.media_player_entity_id, "{{ speaker_entity }}");
assert.equal(voice.sequence[speakIndex].data.language, "nb-NO");
assert.equal(voice.sequence[speakIndex].data.options, undefined);
assert.equal(voice.sequence[speakIndex].data.message, `{{ ${voice.sequence[generateIndex].response_variable}.data | trim }}`);
console.log("Morning summary YAML passes: UI-safe automation, secret-backed scripts/settings, time-preservation instructions, sensor publication and voice wiring.");
