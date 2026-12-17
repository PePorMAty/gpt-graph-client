const colors = ["#2456bb", "#007669", "#7751b5", "#a24827", "#a02e6d", "#24713e"];

export function participantColor(userId: string) {
  let index = 0;
  for (const char of userId) index = (index * 31 + char.charCodeAt(0)) % colors.length;
  return colors[index];
}
