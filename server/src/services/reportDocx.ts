import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';

interface ReportItem {
  elementKind: string;
  elementTitle: string;
  status: string;
  compliancePercentage: number;
  codeReference: string | null;
  modelRequirement: string | null;
  discrepancyDetails: string | null;
}

interface ReportJob {
  complianceIndex: number | null;
  totals: { total: number; matched: number; discrepant: number; missing: number };
  classesPuml: string | null;
  gitRepoUrl: string;
  gitBranch: string;
  verifiedAt: Date | string;
}

const STATUS_LABEL: Record<string, string> = {
  MATCHED: 'Соответствует',
  DISCREPANCY: 'Расхождение',
  NOT_IMPLEMENTED: 'Не реализовано',
};

const KIND_LABEL: Record<string, string> = {
  USE_CASE: 'Прецедент',
  WINDOW: 'Окно',
  TRANSITION: 'Переход',
  ENTITY: 'Сущность',
};

function cell(text: string, bold = false) {
  return new TableCell({
    children: [new Paragraph({ children: [new TextRun({ text, bold, size: 18 })] })],
  });
}

/** Отчёт верификации кода по ТЗ с матрицей трассируемости и PlantUML-диаграммой (п. 1.12). */
export async function buildVerificationDocx(projectName: string, job: ReportJob, items: ReportItem[]): Promise<Buffer> {
  const children: (Paragraph | Table)[] = [];

  children.push(
    new Paragraph({
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: `Отчёт верификации кода по ТЗ: ${projectName}`, bold: true, size: 32 })],
    }),
  );
  children.push(
    new Paragraph({
      children: [
        new TextRun({
          text: `Репозиторий: ${job.gitRepoUrl} (ветка ${job.gitBranch}). Проверка выполнена: ${new Date(job.verifiedAt).toLocaleString('ru-RU')}.`,
          size: 20,
        }),
      ],
    }),
  );
  children.push(
    new Paragraph({
      spacing: { before: 120, after: 240 },
      children: [
        new TextRun({
          text:
            `Индекс соответствия: ${job.complianceIndex ?? 0}%. ` +
            `Всего элементов: ${job.totals.total}, соответствует: ${job.totals.matched}, ` +
            `расхождений: ${job.totals.discrepant}, не реализовано: ${job.totals.missing}.`,
          bold: true,
          size: 22,
        }),
      ],
    }),
  );

  children.push(
    new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: 'Матрица трассируемости', bold: true, size: 26 })] }),
  );

  const rows = [
    new TableRow({
      tableHeader: true,
      children: ['Элемент модели', 'Тип', 'Статус', 'Соответствие, %', 'Элемент кода', 'Расхождение'].map((h) =>
        cell(h, true),
      ),
    }),
    ...items.map(
      (i) =>
        new TableRow({
          children: [
            cell(i.elementTitle),
            cell(KIND_LABEL[i.elementKind] ?? i.elementKind),
            cell(STATUS_LABEL[i.status] ?? i.status),
            cell(String(i.compliancePercentage)),
            cell(i.codeReference ?? '—'),
            cell(i.discrepancyDetails ?? '—'),
          ],
        }),
    ),
  ];

  children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows }));

  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { before: 240 },
      children: [new TextRun({ text: 'Диаграмма классов кода (PlantUML)', bold: true, size: 26 })],
    }),
  );
  children.push(
    new Paragraph({
      children: [
        new TextRun({
          text: job.classesPuml ?? '@startuml\n@enduml',
          font: 'Consolas',
          size: 16,
        }),
      ],
    }),
  );

  const doc = new Document({ creator: 'Archy', title: `Отчёт верификации: ${projectName}`, sections: [{ children }] });
  return Buffer.from(await Packer.toBuffer(doc));
}
