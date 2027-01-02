# Changelog

## 0.11.13

<!-- release-source: 5f013336ffd876d5f63e72b6216fc85159801040 -->

- feat: show next waste pickups below the calendar

## 0.11.12

<!-- release-source: 2d58b352335b3d0166a938fff839e8fd975cf1c3 -->

- feat: set volume under each chosen Sonos room
- docs: note that releases go through deploy.sh

## 0.11.11

<!-- release-source: c78952b1081c1ef63fc3ee3e378739a374966f3d -->

- feat: show labels from Home Assistant on calendar plans
- feat: read locker rooms from the rink's Infoskjermen calendar post
- fix: keep the morning summary when the rink schedule cannot be fetched
- feat: add locker rooms from a rink schedule to the morning summary

## 0.11.10

<!-- release-source: 75dcf4bbdaa59962e955677a8a083ad024e90507 -->

- feat: fill Today's pick from a list sensor

## 0.11.9

<!-- release-source: ae93f76fa7695516bd663a3b72a41fe6249c9ee4 -->

- fix: retry failed pictures on Today's pick
- feat: show pictures linked in a list on Today's pick

## 0.11.8

<!-- release-source: e3e279526c5698098fe935140016fe568dc1ca21 -->

- feat: swipe between list items in Today's pick

## 0.11.7

<!-- release-source: dfdb5baf5ab22ecfd721a34d6e7ed5ce42d6ce46 -->

- fix: copy notification rules without the Clipboard API

## 0.11.6

<!-- release-source: f8c8851809245f606297f14c666c3985abc8dcf8 -->

- feat: name the cause of notification source failures
- fix: close the automation confirmation as soon as the command is sent
- fix: close the scene confirmation as soon as activation is sent
- fix: close the script confirmation as soon as the run is sent

## 0.11.5

<!-- release-source: 3e520eb83ed0ac314d5f427b55af52471d54b819 -->

- feat: show spinners on pending buttons and confirm Sonos commands

## 0.11.4

<!-- release-source: ed04e6c671a1054edf96844869882594d9ea7d04 -->

- feat: reorder Today's pick parts and move picture right
- feat: open Today's pick picture full size

## 0.11.3

<!-- release-source: ecda74d773c1ae6f8bd23c0bc8de1344af89760b -->

- feat: extend Today's pick with icon, height and editor polish
- feat: add Today's pick card built from Home Assistant entities
- feat: let each linked calendar carry its own icon
- feat: show a tiny host tag when running on localhost

## 0.11.2

<!-- release-source: 920897ecd5b605a2e1a79a34143effe8d36dbf0b -->

- feat: word activity events from Home Assistant's own metadata

## 0.11.1

<!-- release-source: 44b6f53ca5dbb1babb260c8a99028fede87122f1 -->

- test: give the energy page history mock a default
- test: remove the animate stub instead of setting it to undefined
- test: add a shuffled test run and document order pitfalls
- test: clear web storage and wait for pages in either language
- test: wait for lazy-loaded pages after navigating
- test: reset event editor calendar features between tests
- test: stop timers leaking between tests
- docs: track non-admin safe Home Assistant calls
- feat: follow only allowlisted HA events for non-admins
- feat: send backup/info only for Home Assistant admins
- docs: plan non-admin safe Home Assistant calls
- docs: track one tyre pressure per wheel
- feat: show one pressure per wheel and mark faulty tyres
- docs: plan tyre pressure per wheel cleanup
- fix: space menu icons from their labels
- docs: track notification rule export and import
- docs: track the compact sources editor toolbar
- docs: describe notification rule export and import
- feat: export and import notification rules in settings
- feat: add a versioned format for notification rule exports
- docs: describe the compact activity sources toolbar
- feat: keep the activity sources toolbar to two rows
- docs: plan notification rule export and import
- docs: track the full-screen activity sources editor
- feat: keep activity source rows readable in the tree
- docs: track non-dismissible notification rules
- feat: add the Can be dismissed switch to notification rules
- feat: let notification rules refuse dismissal
- docs: plan non-dismissible notification rules
- feat: edit activity sources in a full-screen editor
- docs: plan the full-screen activity sources editor

## 0.11.0

<!-- release-source: 7049a5974ebb3e9ddfb271427a8603bc1ecefb7b -->

- docs: track the activity sources tree and unsaved warning
- feat: ask before leaving unsaved activity sources
- feat: group activity sources as a tree
- docs: plan the activity sources tree and unsaved warning
- docs: track the activity sources table
- docs: describe the activity sources table
- feat: choose activity sources from a filterable table
- feat: show a mixed state on shared checkboxes
- docs: plan the activity sources table
- docs: reconcile plan bookkeeping
- feat: support minor and major deploy bumps
- docs: track home status and bell badges
- fix: keep the notification count off the bell
- fix: keep the home status count off the house
- docs: track phone calendar toolbar and header badges
- fix: keep camera and settings counts off their icons
- fix: keep the calendar toolbar inside phone gutters
- docs: track phone header and dock fit
- fix: keep the Sonos play badge clear of its icon
- fix: size the phone home link to the header clock
- fix: keep dock captions inside their destination at large text
- fix: keep the phone header clock clear of the vehicle chip
- docs: track card groups, notifications and Sonos check
- fix: keep /notifications text inside the phone margin
- fix: make card group rows concentric capsules
- docs: close owner additions
- fix: centre the Sonos mini player's end circles
- docs: track activity sources at a glance
- fix: make shared icon buttons round on phones
- feat: show activity sources at a glance
- docs: track remaining English names
- feat: read common untranslated entity names in Bokmål
- docs: plan activity sources, phone icon buttons, Sonos and names
- docs: close owner additions
- docs: track the border radius pass
- feat: choose which event types Latest events shows
- refactor: publish nested radii from their containers
- fix: show only real changes in Latest events
- docs: track Today section artwork
- test: require an icon and card artwork for every Today section
- fix: keep calendar chip remove buttons circular
- docs: plan the activity event filter
- feat: give Recent at home and Home status card artwork
- docs: record owner decision on naming door positions
- fix: centre switch thumbs in their capsule ends
- fix: keep menu and popover items concentric
- fix: nest panel menus, line headers and scene actions concentrically
- fix: inset tab triggers concentrically in their tracks
- refactor: map Today sections to icons and card artwork
- feat: rename Recent at home to Latest events
- docs: plan activity feed polish and the artwork rule
- fix: nest rows and day surfaces concentrically in cards
- fix: keep segment and tab choices concentric
- docs: record panel layout build
- docs: describe Today's paired rows, widths and wall fill
- feat: preview Today's rows in Customize Today
- feat: choose section widths and the wall's fill section in Customize Today
- docs: track owner additions wave C
- feat: let one Today section fill the wall's free space
- feat: keep the header at the top while pages scroll
- feat: lay out Today in configured rows of full and half sections
- feat: store Today section widths and the wall fill choice
- feat: show the clock and weather in the header outside Today
- docs: record owner approval of the panel layout proposal
- feat: shade weekend days in Everyone's day and calendar
- feat: show list type icons in the Lists tabs
- docs: propose panel widths and wall free-space layout
- docs: plan owner additions after the re-critique
- docs: close re-critique follow-ups
- fix: show translated entity names without the device on device pages
- fix: report only appliance programmes as finished
- fix: name untranslated entities by device class in activity
- feat: fold Everyone's day into a day-first agenda on phones
- feat: read Everyone's day from across the room on the wall
- feat: give week titles a third line on the portrait wall
- fix: never cut the waste chip label on the portrait wall
- docs: track wave A follow-up results
- docs: describe calm startup and page skeletons
- feat: keep the first connection calm until it completes
- feat: show page-shaped skeletons while pages load
- feat: show regulator-mode thermostats as heating power in percent
- fix: write logged dates and unknown states readably in activity log
- fix: keep thermostat dial text inside its ring
- docs: describe Recent at home on Today
- feat: add Recent at home as an optional Today section
- fix: format power now rows and total with one rule
- fix: count each power consumer once in power now
- fix: name consumers by device and translate class-named entities
- docs: record owner answers and track re-critique follow-ups
- docs: close 2026-11 review plan
- docs: add energy, price and printer capabilities to PRODUCT.md
- fix: keep the phone home link a 44px touch target
- fix: wrap long settings links at large text sizes
- fix: keep the phone week grid inside its scroller
- docs: update review plan status
- docs: record detector results after type ramp cleanup
- docs: refresh the design sidecar
- docs: record detector false positives
- refactor: name the fixed media backing colour
- refactor: map real-surface radii to radius tokens
- refactor: use type ramp tokens for every font size
- feat: define the type ramp as tokens
- fix: raise robot and lawn map caption to 12px
- docs: record detector baseline for type ramp cleanup
- docs: update review plan status
- docs: describe Home Assistant health
- fix: skip health reads when the app has no health client
- docs: mark Assist voice blocked and hand off the live check
- feat: badge Settings when Home Assistant needs maintenance
- docs: describe Ask the house
- feat: count actionable Home Assistant maintenance in Home status
- feat: ask the house from the header
- feat: show Home Assistant health in Settings
- feat: turn on Ask the house and choose its agent in Settings
- feat: read Home Assistant repairs, backups and notifications
- feat: send a sentence to Home Assistant Assist
- docs: update review plan status
- test: include Electricity price in the settings navigation check
- refactor: use a neutral currency in the price unit comment
- docs: explain how to add and choose an electricity price source
- feat: show today's electricity prices and the cheapest time
- docs: describe Recent at home and the activity log
- feat: configure Recent at home under Settings → Activity
- feat: choose the electricity price sensor in Settings
- feat: replace the Activity link with a full activity log
- docs: describe the 3D printer card
- docs: record electricity price answer in review plan
- feat: show Recent at home on the Smart home overview
- feat: lead a printer's device page with its printer card
- feat: add a 3D printer card to Smart home and the gallery
- feat: curate logbook events into readable sentences
- docs: finish energy phase A and mark price work blocked
- feat: point to Energy setup when Home Assistant has none
- feat: subscribe to the Home Assistant logbook
- feat: describe 3D printers from their device entities
- feat: lead Car & energy with what uses power now
- feat: add a power-now helper for energy readings
- docs: update review plan status
- docs: record calendar week grid after measurements
- docs: record the reading format rule and translated Home Assistant labels
- feat: hide zero light counts on area cards
- feat: format readings with one precision and unit spacing rule
- fix: keep the app store context reachable where AppContext is replaced
- docs: record header first-screen measurements
- docs: document the readable calendar week grid
- feat: collapse the vehicle strip into one phone chip
- docs: record scene tile and alarm page rules
- docs: describe admin sections in Settings → System
- feat: make the calendar Today button read as an action
- feat: lead the alarm page with its state and drop redundant actions
- fix: fade the Smart home sub-nav instead of cutting labels
- feat: move the local calendar filter note into the settings popover
- docs: describe artwork surfaces and selected states
- fix: outline the current Smart home link in forced colours
- test: prove automations ask before running from Settings
- feat: one add control per person in the week grid
- docs: record artwork selected-state contrast
- fix: give scene actions an opaque base over artwork
- feat: drop admin pages from the Smart home More menu
- fix: replace artwork patches behind section links
- feat: show week grid waste pickups as one chip per day
- feat: merge same-date waste pickups on Today
- feat: show Home Assistant state translations for integration states
- feat: move automations, integrations and activity into Settings
- fix: make selected tabs visible over artwork
- fix: keep scene names whole on narrow scene tiles
- feat: show Home Assistant entity names in the dashboard language
- fix: align the vehicle strip with wall header controls
- feat: clamp week grid titles at two lines without mid-word breaks
- feat: load Home Assistant translations for the dashboard language
- fix: drop the green check from a quiet home status
- feat: give week grid width to days on wide screens
- docs: record artwork selected-state findings
- feat: render the Scenes page with the shared scene card
- fix: keep the bell badge for real alerts
- docs: record calendar week grid baseline
- docs: complete review plan preflight
- docs: add 2026-11 review implementation plan
- feat: manage electric vehicles with visual cards
- feat: simplify settings and guided setup
- fix: open the playing Sonos group
- fix: disambiguate Frigate person sensors
- feat: guide unfinished setup from the header
- feat: show live camera person detections
- feat: mark active Sonos playback in the header
- feat: add a refill alert setup form
- fix: inset smart home navigation controls
- fix: show home status on a house badge
- fix: clarify offline status across the board
- feat: jump to a timetable on phones
- fix: keep smart home controls in reach
- fix: distinguish timed plans on Today
- feat: pin energy meters with daily trends
- feat: add per-list grocery shortcuts
- feat: add shopping items from refill alerts
- feat: add home status and room cleaning
- fix: resolve npm audit findings

## 0.10.40

<!-- release-source: 66531754a14cec0a85e4f2940ca7d48da236c50c -->

- feat: add vehicle status, map details and tab icons
- feat: pan and expand the live vehicle map

## 0.10.39

<!-- release-source: b3a88ffc0e952afbb002d37a5962ada21bcd60ec -->

- test: await lazy routes in confirmation checks
- feat: reorder fields within widget lines
- feat: support multiple named fields per widget line

## 0.10.38

<!-- release-source: 09fb8af8f33b325ce3d3b1a70af0c8cadf907081 -->

- feat: preview all notification rules on Today
- feat: support four reorderable widget lines
- fix: match Today background dimming to other pages
- feat: add notification grid zoom and shared widths
- perf: skip unrelated Smart Home card renders
- feat: add notification widget sizes

## 0.10.37

<!-- release-source: abb552a277c94eec46aabbd5b392a24def6c781a -->

- feat: group notification trigger values

## 0.10.36

<!-- release-source: 32ac75118063b504e735991ea822a9151678e458 -->

- feat: add delayed hide conditions for alerts

## 0.10.35

<!-- release-source: 4a450515846f542087ff0312a3e33232a47875db -->

- feat: add configurable fields to alert widgets
- feat: customize alert widgets and popup previews

## 0.10.34

<!-- release-source: cd74966d88e8e541a59bbbfec442f805c1f7a6ab -->

- fix: confine card artwork to a corner
- perf: skip weekly grid renders on sensor updates
- perf: reuse date formatters and settings snapshots
- feat: add six SVG scenes and per-card artwork
- perf: reuse calendar plans across sensor updates
- feat: add optional SVG dashboard artwork

## 0.10.33

<!-- release-source: 9bd6e13631c650c8215f13127daad1c3c7dc7cb8 -->

- feat: unify notification tiles and modal previews
- feat: show live print previews below page titles
- fix: show each person once on the daily board
- fix: improve portrait board readability and touch
- fix: improve portrait touch targets and navigation
- fix: align media and tighten notification cards

## 0.10.32

<!-- release-source: 82006369e23729df42c8b01e159efd8d03560f1c -->

- feat: pair TeslaMate readings with Tesla commands

## 0.10.31

<!-- release-source: cd9e74b7fed7ec00f8b2a20b32b6608eacd8884a -->

- feat: support TeslaMate vehicle data

## 0.10.30

<!-- release-source: 01631fd5f852148e350f0647f198bd4d623dac93 -->

- feat: add EV controls and simplify the header
- fix: match notification previews to the board

## 0.10.29

<!-- release-source: 58884f6aa0b3d5e74f91e7698e01c66dd0f7e942 -->

- feat: add configurable homework panel to Today
- feat: add list icon picker and smooth list changes
- chore: upgrade jsdom and preserve label spacing
- feat: add avatar filters and tap-to-open media

## 0.10.28

<!-- release-source: 51eeace4c340b4277feaed8504bade42ad1b58cd -->

- feat: improve family board and shopping lists
- feat: open notification images in viewer

## 0.10.27

<!-- release-source: 565b7d9ed8c12909367f8ee9a7d17171b91366fc -->

- fix: trim transparent notification image borders
- fix: remove camera status text beside icons
- test: use jsdom storage in Vitest

## 0.10.26

<!-- release-source: cc5ab9818c6d3e5a8c62662282c52e41a6b88365 -->

- fix: repair notification images and validation
- style: soften favorite and calendar corners

## 0.10.25

<!-- release-source: 61fb6222fa124ab12fb38955b0d19a450273f210 -->

- docs: align guidance with updated controls
- test: verify updated interaction flows
- fix: keep compact states readable
- fix: handle planner and setup edge cases
- fix: use Afterglow in user-facing copy
- fix: guide setup with a progress checklist
- fix: group energy readings by device
- fix: prioritize camera viewing and status
- fix: make alarm actions explicit
- fix: keep compact media controls in view
- fix: improve phone calendar and list controls
- feat: improve calendar event creation
- fix: clarify setting scope and save feedback
- fix: separate alerts from device diagnostics
- fix: put editor tasks before previews
- fix: prioritize everyday room controls
- fix: simplify navigation and card discovery
- style: unify shapes and touch targets

## 0.10.24

<!-- release-source: ed1766edf09d732ac9a736b63398b7f7c4028a0a -->

- Revert "fix: trim navigation to everyday destinations"
- fix: start in the saved language and drop needless retry
- fix: trim navigation to everyday destinations
- fix: let device cards use the board width
- fix: make the calendar week readable on the wall display
- fix: clarify board labels and names
- feat: hide setup gaps from the shared board

## 0.10.23

<!-- release-source: 32fb62113b7dbf0bfb4b1205d6f6f43c1b120a6c -->

- feat: show images beside notification cameras
- fix: clarify readings and shrink camera status

## 0.10.22

<!-- release-source: b919da415925ff36c5c2670c838cf9ee463521e6 -->

- feat: add compact camera placement in alerts

## 0.10.21

<!-- release-source: 0bb495177314abab45736c80f2b6473a59635e9b -->

- feat: add printer icon and task camera feeds

## 0.10.20

<!-- release-source: f37d05b674e646e191d608633d3cccf8baa1cc01 -->

- fix: avoid premature HA command timeouts
- fix: hide mini player on Sonos page
- feat: add Sonos mini player with auto-hide

## 0.10.18

<!-- release-source: 39393c2d1718d20b00d5e160b9cb99c342d058b5 -->

- feat: show waste pickups in family calendars

## 0.10.17

<!-- release-source: 0b4b77cd7fe9f0fac16216ea1185074bd9b33226 -->

- style: remove redundant Sonos headings
- feat: put Sonos playback first
- feat: add draggable camera person insets
- fix: patch Vite security vulnerabilities
- feat: add illustrated camera layout settings

## 0.10.16

<!-- release-source: 2a15effeff6e575f9fbd3739a57ea35404b120e8 -->

- feat: add dedicated Sonos controller

## 0.10.15

<!-- release-source: 81f46bdc569e64cc7b85c9a76aec1557d9d8ca19 -->

- fix: make device cards follow the palette

## 0.10.14

<!-- release-source: 6546d5529f2a3717350269476edf3f5bc331cb71 -->

- feat: enlarge scene card activation buttons

## 0.10.13

<!-- release-source: 1404c836d20e539ee80222b1d982dde81fab186c -->

- feat: toggle next-plan descriptions
- feat: add grouped favorites with shared cards
- fix: render safe calendar HTML descriptions

## 0.10.12

<!-- release-source: 46fb25d90e9b181e956206d79ba944134a784079 -->

- feat: clarify settings with cards and icons

## 0.10.11

<!-- release-source: 83943d18c8ff4891b09c80382a983d27e804ae5e -->

- fix: sync main after release workflow
- feat: add adjustable modal glass
- feat: add morning summary dialog and controls

## 0.10.10

<!-- release-source: cf9a0c70d1eaf4a36a063be7200ccf19f121077f -->

- fix: reuse camera playback across views

## 0.10.9

<!-- release-source: f8b01035f39c992da6bf99e4d279a312e3097f0a -->

- docs: refresh design system reference
- feat: add camera shortcut to header
- fix: scale camera insets to video and image

## 0.10.8

<!-- release-source: d9ca2ce54edccbb69c13907cd8ce093ebdb4209b -->

- docs: map agent guides and drop stale audit
- docs: require main unless branching is requested
- feat: cache camera still images
- fix: align person snapshots with camera previews
- feat: make person inset size configurable
- feat: add camera still and person preview choices
- feat: add last-person camera overlays
- fix: show complete camera frames and images
- fix: prefetch and cache person snapshots
- fix: resolve and filter camera entity selections
- fix: clarify camera validation errors
- fix: spin the video loading icon

## 0.10.7

<!-- release-source: 4ff69d526ec5e626a5ad30452f47dd91d27ee85f -->

- test: account for calendar page preloading
- fix: replace camera captions with corner icons
- perf: preload and retain all main pages

## 0.10.6

<!-- release-source: c20f89a37bc49589f715781ee8dca32cf80dea19 -->

- test: cover camera snapshot playback handoff
- test: retain calendar plans during disconnects
- fix: keep active camera video above snapshots
- fix: retain calendar plans during refresh
- feat: animate notification area visibility
- feat: group camera media preview controls
- fix: fade video over retained camera snapshots
- feat: show camera feeds on notification cards
- feat: configure Frigate startup images
- feat: preview snapshots while cameras connect
- feat: add multiple notification triggers

## 0.10.5

<!-- release-source: 50fc711c267202dd2ce30f5ac879c88507dc6e03 -->

- feat: separate cameras from connections
- feat: add go2rtc cameras and person snapshots

## 0.10.4

<!-- release-source: 0036e315fe0f131d2fbec5ba4ed3c49d754244b8 -->

- feat: gate summary playback with input\_boolean

## 0.10.3

<!-- release-source: ffcb13b687ae917ba59cf9d31910f3635af7f44f -->

- feat: choose morning summary playback script

## 0.10.2

<!-- release-source: 4bd2a4996993bdabb0a55fd63bea25fe77b7625f -->

- No changes beyond release metadata.

## 0.10.0

<!-- release-source: 69a38ffab1ea3a19bd3dc7679f8e15bbb74ab112 -->

- feat!: remove path-key timetable authentication
- fix: keep timetable keys out of download URLs

## Unreleased

- Add read-only timetable authentication through `X-Home-Harmony-Key`, keeping the long-lived key out of header-authenticated listings and download URLs.
- Add ordered `downloads` arrays with page-specific signed PNG links that expire after 10 minutes. Update the Home Assistant morning summary examples to use header authentication and local AI Task attachments.

### Breaking changes

- Removed path-key timetable URLs and `timetable_legacy_url_key`; use the `X-Home-Harmony-Key` header and `downloads`.

## 0.9.29

<!-- release-source: 799b07ac587183bee1767d48a3447aef95fba6a8 -->

- style: ease in the celebration checkmark
- feat: refine the glass celebration popup
- feat: animate the final celebration checkmark
- feat: celebrate completing the whole todo list
- fix: allow concurrent to-do item updates

## 0.9.28

<!-- release-source: bc540a74ecfc5715a7e816288aac8664bd9683f7 -->

- feat: allow reordering Today sections
- feat: add configurable morning summary messages
- fix: read summary title and preferred icon
- feat: show dated tasks in calendar views
- feat: expand notification icons and animations

## 0.9.27

<!-- release-source: 68cbc34a5eb0dd54c1832aa31e5e8032a4965bd6 -->

- fix: wait for saves before reading configuration
- feat: preview and style all notifications
- fix: refine notification editor opening
- feat: choose notification style per rule
- feat: set notification pages per rule
- feat: make notification progress text optional
- feat: clarify notification entity controls
- feat: unify notification entity setup and motion
- fix: hide waste collection time on Today
- feat: add collapsible notification editor sections
- feat: customize notification layout and previews

## 0.9.26

<!-- release-source: 246e807f716b581ebc3064d23a6961ae5b71c0a9 -->

- feat: simplify next plan presentation
- feat: simplify next plan card
- fix: replace refresh buttons with error retries
- fix: unify card headings and list controls

## 0.9.25

<!-- release-source: b8aeb97404827d59dbba4bce2ef98fc58be8c222 -->

- fix: collapse completed todos by default

## 0.9.24

<!-- release-source: 7fa78660a5a85f22743a18b4aabc8fa7b409198c -->

- feat: add collapsed completed todo option
- fix: refine list display and planner lookahead

## 0.9.23

<!-- release-source: 596c283fddd1d84ee4e2bb69b2d34e4dbbd44f39 -->

- feat: customize todos and plan look-ahead

## 0.9.22

<!-- release-source: 3051dbba402918b1717d1127c5b8ec028cf2137e -->

- fix: clarify upcoming family plans
- fix: show descriptions in todos and homework

## 0.9.21

<!-- release-source: ea5fde0ca57e883875c6dfb026cfd170b2c683e0 -->

- feat: add homework and to-do details

## 0.9.20

<!-- release-source: e3c106140743223443dfddd875bd78a3c3307465 -->

- feat: add calendar waste collection reminders

## 0.9.19

<!-- release-source: 3a180a53bb12a561d894b2c84a378059d3aaa825 -->

- refactor: remove redundant header home button
- feat: add configurable header weather widget
- feat: polish device detail page
- fix: remove calendar item source labels

## 0.9.18

<!-- release-source: 2af1520054ff3c63df113da3e5234e0aab799273 -->

- fix: show live media in card previews
- feat: suggest entities and preview cards

## 0.9.17

<!-- release-source: 796d2b589f1e2a11cc3746e735bc8836e6975df6 -->

- feat: filter card entities by device
- style: add spacing above add card button
- feat!: rebuild smart home card setup
- feat: organize settings into focused subpages

## 0.9.16

<!-- release-source: 0fd6fb3d210ebfcbdec874169da2ba3d89131bbe -->

- test: stabilize lazy route integration checks
- fix: remove built-in Everyone person
- feat: show camera alert countdown

## 0.9.15

<!-- release-source: 2b97ce847a52246fa0051985934abec3deeea8fd -->

- test: stabilize gallery tests under load
- test: narrow device gallery settings queries
- feat: add searchable entity pickers
- feat: add configurable home notifications
- fix: use WebRTC and HLS for camera playback
- fix: remove border from calendar-member-filter for cleaner styling
- feat: tuck view options behind settings cogs
- fix: show only populated smart home filters

## 0.9.14

<!-- release-source: 395b054c1db29a983547eba6c91a6c80f54c1c95 -->

- feat: add interactive smart home card editing
- feat: group device cards and show live details

## 0.9.13

<!-- release-source: f348140f716e542dfc5965ae7377ffb65bb485d1 -->

- fix: restore shared device card controls
- fix: restore shared device card controls
- feat: reuse device cards with per-card density
- feat: add super compact device cards
- feat: add compact device card comparisons
- feat: add interactive device card gallery

## 0.9.12

<!-- release-source: b492af22784b691e40e5f65b1341afb1dbce8351 -->

- feat: add light colors and opt-in visibility
- docs: fix links in Home Assistant app pages

## 0.9.11

<!-- release-source: 39bafab5ff408562ac4c06da42dcc820ad359a79 -->

- fix: remove redundant border class in FamilyDay component
- fix: detect updates and contain page load failures
- ci: generate changelogs on release
- style: simplify daily calendar empty states

## 0.9.10

<!-- release-source: 6c323cfdfd7e7885c25ba1b905532b91c18d7b34 -->

- feat: add bulk smart home visibility controls
- feat: add smart home visibility filters and groups

## 0.9.9

<!-- release-source: 31c786744c2e5cf0ea54c387a242d40b7a10fc51 -->

- fix: restore deploy checks and quiet test output
- feat: add deploy script
- feat: add tested deploy
- ci: release from VERSION bumps on main
- feat: configure smart home visibility
- feat: add tomorrow plans and cleaner controls
- docs: simplify readme and add screenshots

## 0.9.8

- Download prebuilt app images on Home Assistant updates instead of installing build dependencies and compiling on the device.

## 0.9.7

- Choose which sections appear on Today, with preferences saved automatically and shared across screens.
- Add Everyone’s day (Dagen vår), grouping today's events by person from their selected calendars, including all-day and overnight plans and a separate group for shared events.
- Keep a pre-upgrade settings backup before downgrading: older releases reject the new dashboard settings.

## 0.9.6

- Show the selected day's school activities with weekday tabs, opening or closed status, and highlighted meeting counts.
- Group activities, meetings and messages in a clearer timetable layout, highlight current activities, and make saved PDF/image timetables full width on School.
- Configure calendars directly in a live timetable preview, with multiple sources per category and explanations beside each picker.
- Use the same calendar selections on School and Today. Existing School selections take precedence over separate dashboard assignments; older weekly-only assignments migrate into matching day categories.

## 0.9.5

- Add calendar timetables for school and kindergarten, with events, shared messages, closures and opening hours configured in Settings → Timetables.
- Give calendar timetables a Liquid Glass frame and clearer current-day marker, preserving saved PDF/image timetables.
- Translate known timetable calendar labels between English and Norwegian Bokmål.
- Animate confirmed list additions, edits, completion and deletion for pointer and keyboard input, and show pending checkbox updates.

## 0.9.4

- Refresh the app with Liquid Glass surfaces, clearer calendar cards and consistent modal styling and footers.
- Add twelve global color palettes for light and dark mode, shared across connected screens.
- Add preset and custom person colors, larger calendar avatars and Home Assistant person photos with initials as a fallback.
- Keep a pre-upgrade settings backup before downgrading: older releases reject the new person-color and palette settings.

## 0.9.3

- Add subtle feedback to buttons, switches, menus and dialogs, with instant keyboard actions and gentler reduced-motion transitions.
- Animate task and shopping-list entry, confirmed additions and completion, and show pending feedback when selecting a suggestion.
- Reopen completed items directly from suggestions and disable suggestions already on the list.

## 0.9.2

- Load pages on demand and split the React runtime into a shared bundle, keeping every JavaScript chunk below the build warning limit.
- Keep navigation visible while pages load and scroll to linked sections after their content is ready.
- Separate shared helpers from React components to restore Fast Refresh compatibility and clear lint warnings.

## 0.9.1

- Make list creation easier to find with prominent, labeled plus buttons and inline forms that stay visible while scrolling each list.
- Preserve item drafts after cancellation or failed saves, and show unavailable add actions consistently.
- Open Shopping by default on the Lists page and clarify the Norwegian daily-task label.
- Increase bottom-navigation contrast with a deeper evergreen fill, a sage outline in dark mode and a softer selected tab.

## 0.9.0

- Rebuild the dashboard for a shared portrait touchscreen with clearer calendar, list, school and home-control layouts.
- Improve light and dark contrast, bundle Public Sans locally and enlarge touch targets.
- Simplify smart-home navigation, activate compact mode and distinguish offline information from empty results.
- Keep event actions visible on phones and group optional location and notes fields.
- Add the UX audit and reusable design-system documentation.

## 0.8.8

- Preserve calendar start, end and arrival times without truncating the morning summary.
- Use structured per-group AI output and avoid repeating an already included weekday reminder.
- Keep school and kindergarten summaries focused on practical notices; read weekly notices across all timetable pages and preserve explicit reflector travel directions in notifications and speech.
- Map timetable images to their owner's response field and stop before AI generation if an enabled timetable has no unique personal group.
- When updating the HA examples, add each timetable's exact API `member` as `timetable_member` in its personal group in local `secrets.yaml`, update the summary automation and voice script, and reload scripts.

## 0.8.7

- Keep personal and household-specific values in local Home Assistant secrets; use generic placeholders in repository examples and ignore real `secrets.yaml` files.
- Add repository instructions prohibiting personal information and credentials in committed files.
- Clarify arrival and ice start times in morning summaries when the calendar interval already includes arrival.

## 0.8.6

- Add English and Norwegian Bokmål under App preferences → Language, saved per server and shared across screens.
- Translate app text, dialogs, accessibility labels and known device states, and format dates and numbers in the selected language.
- Include language in settings backups; existing settings without a language default to English. Home Assistant names, calendar/list content and generated summaries retain their original text.
- Keep a pre-upgrade settings backup before downgrading: older app releases reject the new language field.

## 0.8.5

- Add Norwegian morning-summary speech through Home Assistant Cloud, with varied wording on each run.
- Play the summary from a compact button at the top right of its dashboard card, with pending/error feedback and guards for unavailable or running scripts.
- Preserve explicit activity and arrival times, avoid calculating new times, and clarify that school reflector reminders apply on the morning journey unless another time is specified.
- When updating the HA examples, rename the AI Task secret to `main_ai_task_entity`, add `main_announcement_speaker`, install the named voice script in `scripts.yaml`, update the summary automation, and reload scripts.

## 0.8.4

- Show today's morning summary on the Afterglow front page, updating from Home Assistant and preserving group emojis and line breaks.
- Include timetable images in compact AI summaries, with group order, household settings and weekly reminders configured through secrets.
- Store the formatted notification in a reusable template sensor and hide summaries from other days on the dashboard.
- Upgrade the example by merging the new config and secrets entries, updating the automation, and reloading the changed Home Assistant YAML integrations.

## 0.8.3

- Add optional read-only timetable access with an API key in the URL, configured through HAOS options or the environment.
- Include a disabled morning-summary automation draft for family calendars, with editable AI instructions and notification delivery.
- Show ISO week numbers on Today and calendar views.

## 0.8.2

- Return 202 Accepted once a timetable PDF is saved, then convert it in the background and show failures at the top of the app.
- Keep successful iOS shortcut uploads silent. Download and replace installed shortcuts to get the updated behavior.
- Fix Upload URL copying when clipboard access is unavailable or denied, including local HTTP dashboards.

## 0.8.1

- Add a Copy button beside each person's Upload URL on the School page, with success feedback and guidance when clipboard access is unavailable.

## 0.8.0

- Move household setup guidance into a Get started page for connections, people, calendars, lists and school timetables.
- Offer onboarding from Today for unconfigured households and keep it available in the settings menu.
- Remove repeated setup links, helper paragraphs and redundant subtitles across the app while preserving errors and confirmation dialogs.

## 0.7.4

- Apply dark timetable colors directly to the original PNG instead of displaying a filtered SVG that can blur text.
- Use the same original image in previews and enlarged views, including existing uploads and saved dark-image URLs. No re-upload is needed.

## 0.7.3

- Render timetable PDFs at 6,000 pixels on the longest edge for sharper normal and dark images.
- Allow more time for high-resolution conversion of PDFs up to 20 pages.
- Upload existing PDFs again to replace older, lower-resolution images.

## 0.7.2

- Add an opt-in dashboard login bypass for trusted local networks in HAOS, Docker, Node and Vite.
- Keep cross-origin checks and the server-side Home Assistant token when login is disabled.
- Log Home Assistant WebSocket connection failures separately from rejected tokens, without logging credentials.

## 0.7.1

- Ignore surrounding whitespace when loading the Home Assistant token from app options or the environment.
- Distinguish missing tokens from malformed tokens in startup errors without exposing credentials.

## 0.7.0

- Download a signed iOS shortcut from the School board to upload PDFs directly from the Share Sheet.
- Configure the person's upload URL and dashboard password during import, with no credentials embedded in the download.
- Confirm timetable replacement before uploading and show the server response afterward.

## 0.6.0

- Create normal and dark images for every uploaded PDF timetable page.
- Add a shared Dark timetables preference for the dashboard, School board and enlarged views.
- Support dark images for existing PDF uploads without uploading them again.

## 0.4.0

- Upload PDF timetables from the School board or an authenticated API.
- Convert PDFs into private timetable pages shared across dashboard screens.
- Add per-person upload URLs and iOS share-sheet shortcut instructions.
- Include PDF conversion tools in the HAOS container and preserve existing timetables when uploads fail.

## 0.3.0

- Store and export app settings only; calendar events, lists, people and device state stay in Home Assistant.
- Include appearance and selected alarm panel in saved settings.
- Require settings backup format 2; previous formats are not supported.
- Use shared persistent storage by default in development and production builds.
- Run the storage API with Vite development and preview; browser-only storage requires explicit browser mode.

## 0.2.0

- Persist shared household configuration in the HAOS app data folder.
- Authenticate configuration access using each screen’s Home Assistant login.
- Add JSON export/import, explicit browser migration and restore confirmation.
- Detect stale writes and retain unsaved drafts for export or manual retry.
- Replace the static-only nginx container with a Node web and storage server.

## 0.1.0

- Install Home Harmony UI directly from this repository as a Home Assistant OS app.
- Build locally for aarch64 and amd64 and serve the dashboard on configurable port 8099.
- Preserve browser login callbacks and deep links with nginx SPA fallback.
