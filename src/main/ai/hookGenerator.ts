import type { AIProvider, GenerateHookInput } from '../../shared/types';

export interface AiProviderConfig {
  provider: AIProvider;
  model: string;
  apiKey: string;
}

const DEFAULT_MODELS: Record<Exclude<AIProvider, 'none'>, string> = {
  anthropic: 'claude-3-5-haiku-latest',
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
};

const HOOK_SYSTEM_PROMPT = [
  'Tu aides un développeur freelance français (basé à Ivry-sur-Seine) à rédiger UNE accroche ultra-naturelle de prospection locale B2B.',
  'Règles strictes :',
  '- Écris 1 à 2 phrases courtes maximum, en français fluide et direct, comme un mail tapé à la main.',
  '- ZÉRO formule creuse ou jargon IA ("J’espère que vous allez bien", "Dans un monde où", "révolutionner", "booster", "synergie").',
  '- ZÉRO salutation ("Bonjour") et ZÉRO signature : ton texte remplace directement la variable {{custom_hook}} au début du mail.',
  '- Appuie-toi concrètement sur le métier, la ville, le site ou les notes fournis sans jamais inventer de faits faux.',
  '- Retourne uniquement la phrase finale, sans guillemets autour.',
].join('\n');

function buildHookUserPrompt(input: GenerateHookInput): string {
  const lines: string[] = [`Entreprise : ${input.company_name}`];
  if (input.contact_name) lines.push(`Contact : ${input.contact_name}`);
  if (input.niche) lines.push(`Métier / Secteur : ${input.niche}`);
  if (input.city) lines.push(`Ville : ${input.city}`);
  if (input.website) lines.push(`Site web : ${input.website}`);
  if (input.offer_name) lines.push(`Angle de l'offre : ${input.offer_name}`);
  if (input.notes) lines.push(`Détails observés / Notes : ${input.notes}`);
  lines.push(
    '\nRédige maintenant l’accroche personnalisée (1 à 2 phrases courtes max, prête à insérer dans {{custom_hook}}) :'
  );
  return lines.join('\n');
}

function cleanGeneratedHook(raw: string): string {
  let text = raw.replace(/\r?\n+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  text = text.replace(/^(?:["'«“]+)|(?:["'»”]+)$/g, '').trim();
  return text;
}

function resolveEffectiveModel(provider: Exclude<AIProvider, 'none'>, model: string): string {
  const trimmed = (model ?? '').trim();
  return trimmed.length > 0 ? trimmed : DEFAULT_MODELS[provider];
}

async function callProviderCompletion(
  config: AiProviderConfig,
  params: { systemPrompt: string; userPrompt: string; maxTokens: number },
  fetchImpl: typeof fetch
): Promise<string> {
  if (config.provider === 'none') {
    throw new Error('Aucun fournisseur IA sélectionné (provider = none).');
  }

  const apiKey = (config.apiKey ?? '').trim();
  if (!apiKey) {
    throw new Error(`Clé API manquante pour le fournisseur ${config.provider}.`);
  }

  const model = resolveEffectiveModel(config.provider, config.model);

  if (config.provider === 'anthropic') {
    const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: params.maxTokens,
        system: params.systemPrompt,
        messages: [{ role: 'user', content: params.userPrompt }],
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(
        `Erreur API Anthropic (${res.status})${errBody ? ` : ${errBody.slice(0, 200)}` : ''}`
      );
    }

    const data = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    const text = (data.content ?? [])
      .filter((block) => block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join(' ')
      .trim();

    if (!text) {
      throw new Error('Réponse vide reçue depuis Anthropic.');
    }
    return text;
  }

  if (config.provider === 'gemini') {
    const cleanModel = model.replace(/^models\//, '');
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      cleanModel
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: params.systemPrompt }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: params.userPrompt }],
          },
        ],
        generationConfig: {
          maxOutputTokens: params.maxTokens,
          temperature: 0.6,
        },
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(
        `Erreur API Gemini (${res.status})${errBody ? ` : ${errBody.slice(0, 200)}` : ''}`
      );
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const text = parts
      .map((p) => (typeof p.text === 'string' ? p.text : ''))
      .join(' ')
      .trim();

    if (!text) {
      throw new Error('Réponse vide reçue depuis Gemini.');
    }
    return text;
  }

  if (config.provider === 'openai') {
    const res = await fetchImpl('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: params.maxTokens,
        temperature: 0.6,
        messages: [
          { role: 'system', content: params.systemPrompt },
          { role: 'user', content: params.userPrompt },
        ],
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(
        `Erreur API OpenAI (${res.status})${errBody ? ` : ${errBody.slice(0, 200)}` : ''}`
      );
    }

    const data = (await res.json()) as {
      choices?: Array<{
        message?: {
          content?: string | Array<{ text?: string }>;
        };
      }>;
    };
    const rawContent = data.choices?.[0]?.message?.content;
    const text =
      typeof rawContent === 'string'
        ? rawContent.trim()
        : Array.isArray(rawContent)
          ? rawContent
              .map((part) => (typeof part.text === 'string' ? part.text : ''))
              .join(' ')
              .trim()
          : '';

    if (!text) {
      throw new Error('Réponse vide reçue depuis OpenAI.');
    }
    return text;
  }

  throw new Error(`Fournisseur IA non supporté : ${String(config.provider)}`);
}

export async function testAiKey(
  config: AiProviderConfig,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<{ ok: boolean; error: string | null }> {
  try {
    await callProviderCompletion(
      config,
      {
        systemPrompt: 'Réponds uniquement par le mot OK.',
        userPrompt: 'Test de connexion.',
        maxTokens: 16,
      },
      fetchImpl
    );
    return { ok: true, error: null };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function generateCustomHook(
  config: AiProviderConfig,
  input: GenerateHookInput,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<string> {
  if (!input.company_name || input.company_name.trim().length === 0) {
    throw new Error("Le nom de l'entreprise est requis pour générer une accroche personnalisée.");
  }

  const rawText = await callProviderCompletion(
    config,
    {
      systemPrompt: HOOK_SYSTEM_PROMPT,
      userPrompt: buildHookUserPrompt(input),
      maxTokens: 180,
    },
    fetchImpl
  );

  const cleaned = cleanGeneratedHook(rawText);
  if (cleaned.length < 8) {
    throw new Error("L'accroche générée par l'IA est trop courte ou invalide.");
  }

  return cleaned;
}
