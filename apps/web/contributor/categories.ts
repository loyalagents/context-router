export function categoryName(code: string) {
  return code === 'general_preferences'
    ? 'General preferences'
    : code === 'work_context'
      ? 'Work context'
      : code;
}
