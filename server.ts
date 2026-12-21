import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

function getFriendlyApiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const statusMatch =
    (err as { status?: number })?.status ??
    (raw.includes('403') || raw.includes('PERMISSION_DENIED')
      ? 403
      : raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')
        ? 429
        : raw.includes('400') || raw.includes('API_KEY_INVALID')
          ? 400
          : 500);

  if (statusMatch === 403 || raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID')) {
    return {
      status: statusMatch,
      message: 'تعذّر الاتصال بخدمة كتابة الأغاني. تحقق من مفتاح API في إعدادات المشروع (Settings > Secrets).',
    };
  }
  if (statusMatch === 429 || raw.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: 'وصلنا للحد الأقصى ديال الطلبات حالياً. تسنى شوية وحاول مرة أخرى.',
    };
  }
  return {
    status: 500,
    message: 'وقع خطأ غير متوقع فاش كنا كنقادو الأغنية. حاول مرة أخرى.',
  };
}

function clampArrayLength(arr: unknown, length: number, fallback: number[]): number[] {
  if (!Array.isArray(arr)) return fallback;
  const result: number[] = [];
  for (let i = 0; i < length; i++) {
    const val = Number(arr[i]);
    result.push(val ? 1 : 0);
  }
  return result;
}

const app = express();
app.use(express.json({ limit: '1mb' }));

app.post('/api/song/generate', async (req: Request, res: Response) => {
  try {
    const topic = String(req.body?.topic ?? '').trim();
    const genre = String(req.body?.genre ?? 'شعبي عصري').trim();
    const mood = String(req.body?.mood ?? 'دافئ وحنين').trim();
    const language = String(req.body?.language ?? 'الدارجة المغربية').trim();
    const scaleHint = String(req.body?.scale ?? '').trim();

    if (!topic) {
      res.status(400).json({ error: 'كتب لينا الفكرة أو الموضوع ديال الأغنية أولاً.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'مفتاح GEMINI_API_KEY ما مضبوطش في إعدادات المشروع (Settings > Secrets).',
      });
      return;
    }

    const prompt = `
أنت ملحن وكاتب كلمات أغانٍ محترف متخصص في الموسيقى المغربية والعربية المعاصرة.
المطلوب: قاد مشروع أغنية متكامل وقابل للعزف والتغني فوراً بناءً على المعطيات التالية:
- الفكرة / الموضوع: ${topic}
- اللون الموسيقي (الستايل): ${genre}
- الإحساس / الجو العام: ${mood}
- اللغة: ${language}
${scaleHint ? `- المقام المفضل: ${scaleHint}` : ''}

قواعد مهمة:
1. الكلمات تكون طبيعية، شاعرية، موزونة ومغناة بسلاسة (إذا كانت الدارجة المغربية فلتكن دارجة مغربية حقيقية وراقية بلا تصنع).
2. قسم الأغنية لمقاطع واضحة: مقدمة (intro)، كوبليه 1 (verse)، اللازمة / الرفران (chorus)، كوبليه 2 (verse)، بريدج (bridge)، وخاتمة (outro).
3. اختار سرعة BPM مناسبة للستايل (بين 70 و 145).
4. اختار مقام scale واحد من هاد اللائحة فقط: "minor", "major", "hijaz", "kurd", "bayati", "nahawand".
5. اختار نغمة أساس rootNote واحدة من هاد اللائحة فقط: "C", "D", "E", "F", "G", "A", "B".
6. عطيني 4 درجات أكوردات (chordDegrees) أرقام من 0 حتى 6 (مثلا [0, 3, 4, 0] أو [0, 5, 3, 4]) وأسماءها النصية في chordLabels.
7. عطيني إيقاع 16 خطوة (كل قيمة 0 أو 1) للطبلة (kick)، السنير (snare)، الهاي هات (hihat)، والدربوكة/الكلاب (perc) يكون متناغم مع الستايل.
8. عطيني نصيحة قصيرة وواضحة بالدارجة المغربية لكيفية غناء وتسجيل هاد الأغنية (productionAdvice).
`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction:
        'أعد النتيجة بصيغة JSON مطابقة للـ schema المطلوب فقط بدون أي شرح إضافي خارج JSON.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            concept: { type: 'string' },
            bpm: { type: 'integer' },
            rootNote: { type: 'string' },
            scale: {
              type: 'string',
              enum: ['minor', 'major', 'hijaz', 'kurd', 'bayati', 'nahawand'],
            },
            rhymeScheme: { type: 'string' },
            productionAdvice: { type: 'string' },
            chordDegrees: {
              type: 'array',
              items: { type: 'integer' },
            },
            chordLabels: {
              type: 'array',
              items: { type: 'string' },
            },
            drums: {
              type: 'object',
              properties: {
                kick: { type: 'array', items: { type: 'integer' } },
                snare: { type: 'array', items: { type: 'integer' } },
                hihat: { type: 'array', items: { type: 'integer' } },
                perc: { type: 'array', items: { type: 'integer' } },
              },
              required: ['kick', 'snare', 'hihat', 'perc'],
            },
            melodySteps: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  step: { type: 'integer' },
                  scaleDegree: { type: 'integer' },
                  octaveOffset: { type: 'integer' },
                  durationSteps: { type: 'integer' },
                },
                required: ['step', 'scaleDegree', 'durationSteps'],
              },
            },
            sections: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  type: {
                    type: 'string',
                    enum: ['intro', 'verse', 'prechorus', 'chorus', 'bridge', 'outro'],
                  },
                  label: { type: 'string' },
                  chords: { type: 'string' },
                  lyrics: { type: 'string' },
                  deliveryTip: { type: 'string' },
                },
                required: ['type', 'label', 'chords', 'lyrics', 'deliveryTip'],
              },
            },
          },
          required: [
            'title',
            'concept',
            'bpm',
            'rootNote',
            'scale',
            'rhymeScheme',
            'productionAdvice',
            'chordDegrees',
            'chordLabels',
            'drums',
            'sections',
          ],
        },
      },
    });

    const rawJson = interaction.output_text?.trim();
    if (!rawJson) {
      throw new Error('لم يصل رد نصي من نموذج كتابة الأغاني.');
    }

    const parsed = JSON.parse(rawJson);
    const validRoots = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
    const validScales = ['minor', 'major', 'hijaz', 'kurd', 'bayati', 'nahawand'];

    const normalized = {
      title: String(parsed.title || 'أغنية جديدة'),
      concept: String(parsed.concept || topic),
      bpm: Math.max(65, Math.min(160, Math.round(Number(parsed.bpm) || 96))),
      rootNote: validRoots.includes(parsed.rootNote) ? parsed.rootNote : 'D',
      scale: validScales.includes(parsed.scale) ? parsed.scale : 'hijaz',
      rhymeScheme: String(parsed.rhymeScheme || 'A-B-A-B'),
      productionAdvice: String(parsed.productionAdvice || ''),
      chordDegrees: Array.isArray(parsed.chordDegrees) && parsed.chordDegrees.length >= 4
        ? parsed.chordDegrees.slice(0, 4).map((d: unknown) => Math.max(0, Math.min(6, Math.round(Number(d) || 0))))
        : [0, 3, 4, 0],
      chordLabels: Array.isArray(parsed.chordLabels) && parsed.chordLabels.length >= 4
        ? parsed.chordLabels.slice(0, 4).map(String)
        : ['I', 'IV', 'V', 'I'],
      drums: {
        kick: clampArrayLength(parsed.drums?.kick, 16, [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0]),
        snare: clampArrayLength(parsed.drums?.snare, 16, [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0]),
        hihat: clampArrayLength(parsed.drums?.hihat, 16, [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0]),
        perc: clampArrayLength(parsed.drums?.perc, 16, [0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0]),
      },
      melodySteps: Array.isArray(parsed.melodySteps) ? parsed.melodySteps.slice(0, 16) : [],
      sections: Array.isArray(parsed.sections) ? parsed.sections : [],
    };

    res.json(normalized);
  } catch (err) {
    const info = getFriendlyApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

app.post('/api/song/rewrite-section', async (req: Request, res: Response) => {
  try {
    const title = String(req.body?.title ?? '').trim();
    const genre = String(req.body?.genre ?? '').trim();
    const language = String(req.body?.language ?? 'الدارجة المغربية').trim();
    const sectionLabel = String(req.body?.sectionLabel ?? '').trim();
    const currentLyrics = String(req.body?.currentLyrics ?? '').trim();
    const instruction = String(req.body?.instruction ?? '').trim();

    if (!currentLyrics && !instruction) {
      res.status(400).json({ error: 'أضف الكلمات أو التوجيه المطلوب للتعديل.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'مفتاح GEMINI_API_KEY ما مضبوطش في إعدادات المشروع (Settings > Secrets).',
      });
      return;
    }

    const prompt = `
أعد كتابة أو تحسين هذا المقطع من الأغنية:
- عنوان الأغنية: ${title || 'بدون عنوان'}
- الستايل: ${genre || 'عصري'}
- اللغة: ${language}
- المقطع: ${sectionLabel || 'مقطع'}
- الكلمات الحالية:
${currentLyrics || '(فارغ — اكتب مقطعاً جديداً)'}

- المطلوب من التعديل: ${instruction || 'حسن الإيقاع والقافية وخلي الإحساس أقوى'}
`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction: 'أعد النتيجة بصيغة JSON مطابقة للـ schema فقط.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            lyrics: { type: 'string' },
            deliveryTip: { type: 'string' },
          },
          required: ['lyrics', 'deliveryTip'],
        },
      },
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
    res.json({
      lyrics: String(parsed.lyrics || currentLyrics),
      deliveryTip: String(parsed.deliveryTip || ''),
    });
  } catch (err) {
    const info = getFriendlyApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

app.post('/api/song/rhymes', async (req: Request, res: Response) => {
  try {
    const word = String(req.body?.word ?? '').trim();
    const language = String(req.body?.language ?? 'الدارجة المغربية').trim();
    const mood = String(req.body?.mood ?? '').trim();

    if (!word) {
      res.status(400).json({ error: 'كتب كلمة أو آخر شطر باش نقترحو عليك قوافي.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'مفتاح GEMINI_API_KEY ما مضبوطش في إعدادات المشروع (Settings > Secrets).',
      });
      return;
    }

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: `عطيني 8 قوافي ذكية وسهلة الغناء بـ ${language} تمشي مع كلمة أو شطر: "${word}". الجو العام: ${mood || 'متنوع'}. لكل قافية عطيني كلمة + شطر قصير مقترح + الطابع ديالها.`,
      system_instruction: 'أعد النتيجة بصيغة JSON مطابقة للـ schema فقط.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            suggestions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  word: { type: 'string' },
                  phrase: { type: 'string' },
                  vibe: { type: 'string' },
                },
                required: ['word', 'phrase', 'vibe'],
              },
            },
          },
          required: ['suggestions'],
        },
      },
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{"suggestions":[]}');
    res.json({
      suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions.slice(0, 8) : [],
    });
  } catch (err) {
    const info = getFriendlyApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Naghma Studio server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
