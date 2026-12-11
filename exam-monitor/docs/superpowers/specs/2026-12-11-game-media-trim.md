# Game media trimming design
Approved in chat on December 11, 2026.

Audio/video media slides have draggable start/end handles, editable timestamps, Preview clip and Reset trim. Save playback boundaries with media; retain original bytes. The same boundaries apply to editor playback, whole-game preview and classroom playback/replay. Replacing a file resets trim. Images and legacy YouTube embeds do not expose trimming. Existing untrimmed games retain full playback. The teacher still advances to the question manually.

Approach: non-destructive playback boundaries instead of server transcoding. This avoids upload delays and retains reversible edits; it does not produce a separate shortened download.
