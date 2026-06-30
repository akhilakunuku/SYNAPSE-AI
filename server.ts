import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json());

// Lazy initialization of the Gemini client to prevent startup crashes if key is initially unset
let aiClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  if (!aiClient) {
    const key = process.env.GEMINI_API_KEY;
    if (!key) {
      throw new Error("GEMINI_API_KEY environment variable is missing. Please add it via Settings > Secrets.");
    }
    aiClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
  }
  return aiClient;
}

// 1. Task Prioritization and Smart Scheduling API
app.post("/api/companion/prioritize", async (req, res) => {
  try {
    const { tasks, currentDateTime } = req.body;
    const ai = getGeminiClient();

    const prompt = `
      You are an expert AI productivity companion.
      Your task is to analyze the user's tasks list and create an optimal prioritized order and schedule for today.
      
      Current Date/Time: ${currentDateTime}
      Tasks Data: ${JSON.stringify(tasks)}

      Perform the following logic:
      1. For each incomplete task, assess its proximity to the deadline, its estimatedHours, and its user priority.
      2. Calculate a priority score between 1 and 100 (where 100 is absolute highest priority).
      3. Categorize each task (e.g., Academics, Work, Health, Personal, Bills, Career).
      4. Write a 1-2 sentence supportive explanation of why this priority score was assigned.
      5. Generate a hourly suggested schedule (array of slots) for today/tomorrow starting from the current hour of ${currentDateTime}. 
         - Create realistic 60 to 120-minute focus sessions for highly urgent tasks.
         - Insert recharge breaks (10-30 mins) between intense sessions.
         - Add a routine/buffer slot for routine stuff.
         - Use the real task IDs in the "taskId" field of the schedule slot where applicable.
    `;

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            prioritizedTasks: {
              type: Type.ARRAY,
              description: "List of tasks with AI prioritization evaluations",
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  aiPriorityScore: { type: Type.INTEGER },
                  aiReasoning: { type: Type.STRING },
                  aiCategory: { type: Type.STRING }
                },
                required: ["id", "aiPriorityScore", "aiReasoning", "aiCategory"]
              }
            },
            suggestedSchedule: {
              type: Type.ARRAY,
              description: "Hourly timetable slots for today's activities",
              items: {
                type: Type.OBJECT,
                properties: {
                  timeSlot: { type: Type.STRING, description: "e.g., '10:00 - 11:30' or '11:30 - 11:45'" },
                  taskId: { type: Type.STRING, description: "ID of the scheduled task, or empty if break/buffer" },
                  title: { type: Type.STRING, description: "Actionable name e.g., 'Focus: Prepare Report', 'Quick Recharge Break'" },
                  type: { type: Type.STRING, description: "Must be: 'task', 'break', 'buffer', or 'routine'" },
                  durationMinutes: { type: Type.INTEGER }
                },
                required: ["timeSlot", "title", "type", "durationMinutes"]
              }
            }
          },
          required: ["prioritizedTasks", "suggestedSchedule"]
        }
      }
    });

    const resultText = response.text || "{}";
    res.json(JSON.parse(resultText));
  } catch (error: any) {
    console.error("Prioritize API error:", error);
    res.status(500).json({ error: error.message || "Failed to prioritize tasks." });
  }
});

// 2. Task Breakdown Generator API
app.post("/api/companion/breakdown", async (req, res) => {
  try {
    const { title, description, estimatedHours } = req.body;
    const ai = getGeminiClient();

    const prompt = `
      As an expert AI planner, help a procrastinating user break down the following daunting task into 3 to 5 realistic micro-steps.
      Each step should be highly actionable, starting with a clear action verb, and should specify an estimated completion time in minutes.
      
      Task Title: "${title}"
      Task Description: "${description || "No description provided."}"
      Estimated Total Time: ${estimatedHours || 1} hours

      Keep steps realistic so they reduce anxiety. The sum of minutes can be slightly flexible but should represent a solid start.
    `;

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: "Highly specific, bite-sized micro-task title." },
              estimatedMinutes: { type: Type.INTEGER, description: "Time to complete in minutes (10-60)." }
            },
            required: ["title", "estimatedMinutes"]
          }
        }
      }
    });

    const resultText = response.text || "[]";
    res.json(JSON.parse(resultText));
  } catch (error: any) {
    console.error("Breakdown API error:", error);
    res.status(500).json({ error: error.message || "Failed to generate breakdown." });
  }
});

// 3. Productivity Coach Dashboard Insights API
app.post("/api/companion/coach-insight", async (req, res) => {
  try {
    const { tasks, habits, currentDateTime } = req.body;
    const ai = getGeminiClient();

    const prompt = `
      You are an encouraging and analytical AI Productivity Coach.
      Assess the user's current productivity snapshot:
      - Tasks list: ${JSON.stringify(tasks)}
      - Habits tracking: ${JSON.stringify(habits)}
      - Current date and time: ${currentDateTime}

      Perform a helpful coaching evaluation:
      1. Calculate an objective productivity index (0-100) based on completed tasks, task backlog, and habit completion streaks.
      2. Identify 2 key psychological or scheduling strengths you notice (e.g., "Keeps detailed task notes", "Maintaining a solid 3-day habit streak").
      3. Formulate 2 direct, actionable recommendations to improve performance today (e.g., "Schedule 'Work task' before noon to avoid mental fatigue").
      4. Provide a focus allocation tip tailored to their exact workload.
    `;

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            score: { type: Type.INTEGER },
            strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
            recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
            focusTimeSuggestion: { type: Type.STRING, description: "A tailored recommendation of how to schedule their focus sessions." }
          },
          required: ["score", "strengths", "recommendations", "focusTimeSuggestion"]
        }
      }
    });

    const resultText = response.text || "{}";
    res.json(JSON.parse(resultText));
  } catch (error: any) {
    console.error("Coach insight API error:", error);
    res.status(500).json({ error: error.message || "Failed to generate coaching insights." });
  }
});

// 4. Personalized Smart Productivity Chat API
app.post("/api/companion/chat", async (req, res) => {
  try {
    const { messages, tasks, habits, currentDateTime } = req.body;
    const ai = getGeminiClient();

    // Reconstruct the message history
    const geminiContents = messages.map((m: any) => ({
      role: m.role === "user" ? "user" : "model",
      parts: [{ text: m.content }]
    }));

    // Inject system instruction in config
    const systemInstruction = `
      You are an encouraging, empathetic, and highly practical AI Productivity Companion and Coach.
      Your goal is to help the user manage anxiety, conquer procrastination, organize tasks, and take action.
      
      Current Date/Time Context: ${currentDateTime}
      User's Current Tasks: ${JSON.stringify(tasks)}
      User's Current Habits: ${JSON.stringify(habits)}

      Rules:
      1. Be warm, supportive, and conversational. Speak like a friendly mentor or study partner.
      2. Actively reference their actual tasks and habits when relevant (e.g. "I notice you have an assignment due tomorrow, let's take care of that together!").
      3. Keep your advice short, structured, and easy to read. Use bullet points and bold text for key points.
      4. If they seem overwhelmed or anxious, guide them to pick exactly ONE small thing to do right now, and offer to break it down.
      5. Strictly avoid long-winded paragraphs. Keep replies punchy and focused on action steps.
    `;

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: geminiContents,
      config: {
        systemInstruction: systemInstruction,
        temperature: 0.7,
      }
    });

    res.json({ reply: response.text });
  } catch (error: any) {
    console.error("Chat API error:", error);
    res.status(500).json({ error: error.message || "Failed to send chat message." });
  }
});

async function start() {
  // Vite dev or production static file server middleware
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });
}

start();
