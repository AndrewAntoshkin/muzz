/** Пароль, который человек задаёт сам. Сгенерированный при регистрации короче не бывает. */
export function passwordError(password: string): string | null {
  if (!password) return "Укажите пароль";
  if (password.length < 8) return "Пароль должен быть не короче 8 символов";
  if (password.length > 200) return "Пароль слишком длинный";
  return null;
}
