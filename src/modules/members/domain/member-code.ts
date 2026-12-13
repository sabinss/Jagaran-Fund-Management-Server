/**
 * Member code from a name and the next sequence.
 * "Sabin Shrestha" + 1 → "SAB-SHR-001".
 * A single name uses the same three letters on both sides: "Ram" + 1 → "RAM-RAM-001".
 */
export function generateMemberCode(fullName: string, sequence: number): string {
  const nameParts = fullName.trim().split(/\s+/).filter(Boolean);
  const firstName = nameParts[0] ?? "";
  const lastName = nameParts[nameParts.length - 1] ?? "";
  const firstCode = firstName.substring(0, 3).toUpperCase();
  const lastCode = lastName.substring(0, 3).toUpperCase();
  const memberNumber = String(sequence).padStart(3, "0");
  return `${firstCode}-${lastCode}-${memberNumber}`;
}
