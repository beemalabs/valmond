export const isSlug = (value) => typeof value === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 48;
export const isEmail = (value) => typeof value === "string" && value.length <= 254
  && /^[^\s@<>:"()\[\]\\?#/%]+@(?:[a-z0-9-]+\.)+[a-z0-9-]+$/i.test(value);

export class FormError extends Error {
  constructor(message, field = null, status = 422) {
    super(message);
    this.field = field;
    this.status = status;
  }
}
