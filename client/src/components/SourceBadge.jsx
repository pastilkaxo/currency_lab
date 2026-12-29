// Показывает, откуда курс. Учебные курсы помечаются явно, чтобы их не приняли за настоящие.
// Принимает поля результата конвертации: source ('live' | 'sample'), provider, date.
const LABELS = {
  ecb: 'Курс ЕЦБ',
  'currency-api': 'Курс currency-api',
  mixed: 'Кросс-курс ЕЦБ + currency-api',
};

export default function SourceBadge({ source, provider, date }) {
  if (!source) return null;
  // Всё, что не live (или помечено провайдером sample), — учебное. Название источника не показываем.
  if (source !== 'live' || provider === 'sample') {
    return <span className="badge warn">Учебные курсы, не настоящие</span>;
  }
  // Старые ответы без provider были только от ЕЦБ.
  const label = LABELS[provider] ?? LABELS.ecb;
  return (
    <span className="badge">
      {label} на {date}
    </span>
  );
}
