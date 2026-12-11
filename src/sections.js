// Fixed top level of every spec. The LLM fills in what is under each section
// (or marks a section as not applicable), but never invents new top-level ones,
// so the table of contents shows complete coverage before anything is expanded.

export const SECTIONS = [
  {
    id: 'purpose',
    en: ['Purpose and users', 'Why the product exists, who uses it and what they get from it.'],
    ru: ['Назначение и пользователи', 'Зачем существует продукт, кто им пользуется и что получает.'],
  },
  {
    id: 'scenarios',
    en: ['User scenarios', 'End-to-end journeys users go through.'],
    ru: ['Пользовательские сценарии', 'Сквозные пути, которые проходит пользователь.'],
  },
  {
    id: 'features',
    en: ['Features and business rules', 'What the system does and the rules it enforces.'],
    ru: ['Функции и бизнес-правила', 'Что делает система и какие правила соблюдает.'],
  },
  {
    id: 'interfaces',
    en: ['Screens and interfaces', 'Screens, commands, endpoints and other surfaces users or clients touch.'],
    ru: ['Экраны и интерфейсы', 'Экраны, команды, эндпоинты и другие точки контакта.'],
  },
  {
    id: 'data',
    en: ['Data', 'What the system remembers about users and the world, and for how long.'],
    ru: ['Данные', 'Что система помнит о пользователе и мире и как долго.'],
  },
  {
    id: 'integrations',
    en: ['External systems and integrations', 'Third-party services and other systems it depends on or feeds.'],
    ru: ['Внешние системы и интеграции', 'Сторонние сервисы и системы, от которых зависит или которые питает.'],
  },
  {
    id: 'edge-cases',
    en: ['Errors, edge cases and limits', 'What happens when things go wrong or inputs are unusual.'],
    ru: ['Ошибки, крайние случаи, ограничения', 'Что происходит, когда что-то идёт не так или ввод необычный.'],
  },
  {
    id: 'open-questions',
    en: ['Open questions and ambiguities', 'Behavior the code leaves unclear, inconsistent or undecided.'],
    ru: ['Открытые вопросы и неоднозначности', 'Поведение, которое код оставляет неясным, противоречивым или нерешённым.'],
  },
];

export const SECTION_IDS = SECTIONS.map((s) => s.id);

export function sectionText(section, language) {
  const [title, summary] = section[language] ?? section.en;
  return { title, summary };
}

const LANGUAGE_NAMES = { en: 'English', ru: 'Russian', de: 'German', fr: 'French', es: 'Spanish', uk: 'Ukrainian' };

export function languageName(code) {
  return LANGUAGE_NAMES[code] ?? code;
}
