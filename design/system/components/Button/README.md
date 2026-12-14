# Button

Buttons trigger an action; one primary per area at most.

- **Primary** (`lf-btn--primary`): the commit action of a page or dialog: "บันทึก & Apply", "เชื่อมต่อ", "เริ่มตั้งค่า".
- **Secondary** (default): everything else, including Restart and row actions.
- **Destructive** (`lf-btn--destructive`): delete, kill, sign out. Always confirm with a Dialog that states the consequence.
- **Ghost**: dismiss and cancel next to a primary.
- Sizes: `control-md` (36px) by default, `lf-btn--sm` (30px) in table rows and toolbars. Icon-only buttons are `lf-btn--sm lf-btn--icon` and must carry `aria-label`.
- Loading keeps the width: swap the label for spinner + "กำลัง…" and set `aria-busy`.
- A link styled as a button is an `<a class="lf-btn">`; never put a button inside a link.
