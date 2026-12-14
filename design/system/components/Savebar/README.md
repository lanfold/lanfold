# Savebar

The bar at the end of every settings page, LuCI's Save / Save & Apply model.

- "บันทึก" stores a draft; "บันทึก & Apply" applies it with rollback: the system reverts after 90 seconds unless the person confirms.
- Shows how many changes are unapplied; the same count appears in the sidebar footer and links to the page.
- With no changes it shows "ไม่มีการเปลี่ยนแปลง" and the buttons stay enabled.
