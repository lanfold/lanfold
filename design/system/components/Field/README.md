# Field

A settings row: label column (`field-label`, 220px) beside the control, wrapping above it when narrow.

- Every input has a visible `<label for>`; help text sits under the control in `caption` size.
- Validate on blur. Error text says what is wrong and how to fix it ("300 เกิน 255"), never just "ไม่ถูกต้อง".
- Warning (`is-warning`) for values that are allowed but risky, such as a subnet overlapping the WAN.
- A changed-but-unapplied value shows an `info` dot on the field and a "ย้อนกลับ" link.
- Technical inputs use `mono`. Password inputs are `type="password"`.
- On save failure, a danger Callout at the top lists each failing field as a link to it.
