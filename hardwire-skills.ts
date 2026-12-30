// Reads Hardwire's own built-in know-how skills (hardwire/skills/*.md) for the hardwire_skill
// tool. Format mirrors Hardwire's skills.py: a `# Title`, `When: ...`, always text, `## id: title`
// sections with optional `Needs: a, b`, plus optional `<name>/*.md` extra pages as sections.

import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { HardwireError } from "./logic.ts"

export type HardwareSkillSection = { id: string; title: string; needs: string[]; text: string }
export type HardwareSkill = { name: string; title: string; when: string; always: string; sections: Record<string, HardwareSkillSection> }
export type HardwareSkillsConfig = { skillsDir?: string; cwd?: string; command?: string[]; env?: Record<string, string> }
export type HardwareSkillList = {
  dir: string
  skills: Array<{ name: string; title: string; when: string; sections: Array<{ id: string; title: string; chars: number }> }>
}

const SKILL_NAME = /^[a-z0-9-]+$/
const SECTION_HEADING = /^## ([a-z0-9-]+): (.+)$/gm

function hasSkills(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory() && fs.readdirSync(dir).some((name) => name.endsWith(".md"))
  } catch {
    return false
  }
}

function probePython(interpreter: string, config: HardwareSkillsConfig): string | undefined {
  const code = "import hardwire, pathlib; print(pathlib.Path(hardwire.__file__).resolve().parent / 'skills')"
  try {
    const env = { ...process.env, ...(config.env ?? {}) }
    const out = spawnSync(interpreter, ["-c", code], { cwd: config.cwd, env, encoding: "utf8", timeout: 4000 })
    if (out.status !== 0) return undefined
    const lines = String(out.stdout ?? "").trim().split(/\r?\n/)
    const candidate = lines[lines.length - 1]?.trim()
    return candidate && hasSkills(candidate) ? candidate : undefined
  } catch {
    return undefined
  }
}

function commandOnPath(name: string): string | undefined {
  if (name.includes("/") || name.includes("\\")) return name
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue
    const candidate = path.join(dir, name)
    if (fs.existsSync(candidate)) return candidate
  }
  return undefined
}

/** Best-effort location of Hardwire's skills folder (the one holding bare-metal.md, sensor-driver.md, ...). */
export function locateSkillsDir(config: HardwareSkillsConfig): string | undefined {
  if (config.skillsDir) {
    const direct = path.resolve(config.skillsDir)
    if (hasSkills(direct)) return direct
    for (const sub of ["hardwire/skills", "skills"]) {
      const candidate = path.join(direct, sub)
      if (hasSkills(candidate)) return candidate
    }
    return undefined
  }
  if (config.cwd) {
    for (const sub of ["hardwire/skills", "skills"]) {
      const candidate = path.join(path.resolve(config.cwd), sub)
      if (hasSkills(candidate)) return candidate
    }
  }
  const command = config.command ?? []
  if (command.length > 0) {
    const exe = command[0]
    const base = path.basename(exe).toLowerCase()
    if (/^python(\d+(\.\d+)*)?$/.test(base) || base.startsWith("pypy")) {
      const found = probePython(exe, config)
      if (found) return found
    }
    // A launcher script (for example a uv tool shim) whose shebang names the Python interpreter.
    const onPath = commandOnPath(exe)
    if (onPath) {
      try {
        const fd = fs.openSync(onPath, "r")
        const buf = Buffer.alloc(256)
        const n = fs.readSync(fd, buf, 0, buf.length, 0)
        fs.closeSync(fd)
        const first = buf.subarray(0, n).toString("utf8").split(/\r?\n/)[0]
        const match = /^#!\s*(\S+)(?:\s+(.*))?$/.exec(first)
        if (match && /python/i.test(path.basename(match[1]))) {
          const found = probePython(match[1], config)
          if (found) return found
        }
      } catch {}
    }
  }
  return undefined
}

function parseSkillFile(file: string): HardwareSkill {
  const name = path.basename(file, ".md")
  const baseDir = file.slice(0, -3)
  const raw = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n").replace(/\{dir\}/g, baseDir.replace(/\\/g, "/"))
  const headings = [...raw.matchAll(SECTION_HEADING)]
  const headEnd = headings.length > 0 ? headings[0].index! : raw.length
  const head = raw.slice(0, headEnd)
  const header = /^# (.+)\nWhen: (.+)\n([\s\S]*)$/.exec(head)
  if (!header) throw new HardwireError("skill_invalid", `Hardwire skill ${name}.md has no '# Title' / 'When:' header`)
  const sections: Record<string, HardwareSkillSection> = {}
  headings.forEach((match, index) => {
    const start = match.index! + match[0].length
    const end = index + 1 < headings.length ? headings[index + 1].index! : raw.length
    let text = raw.slice(start, end)
    const needs = /^\s*Needs: (.+)\n/.exec(text)
    let required: string[] = []
    if (needs) {
      required = needs[1]
        .trim()
        .split(/[,\s]+/)
        .filter(Boolean)
      text = text.slice(needs[0].length)
    }
    sections[match[1]] = { id: match[1], title: match[2].trim(), needs: required, text: text.trim() }
  })
  try {
    if (fs.statSync(baseDir).isDirectory()) {
      for (const page of fs
        .readdirSync(baseDir)
        .filter((entry) => entry.endsWith(".md"))
        .sort()) {
        const content = fs.readFileSync(path.join(baseDir, page), "utf8").replace(/\r/g, "").replace(/\{dir\}/g, baseDir.replace(/\\/g, "/"))
        const newline = content.indexOf("\n")
        const first = newline >= 0 ? content.slice(0, newline) : content
        const body = newline >= 0 ? content.slice(newline + 1) : ""
        const id = path.basename(page, ".md")
        if (!SKILL_NAME.test(id)) continue
        sections[id] = { id, title: first.replace(/^# /, "").trim(), needs: [], text: body.trim() }
      }
    }
  } catch {}
  return { name, title: header[1].trim(), when: header[2].trim(), always: header[3].trim(), sections }
}

export class HardwareSkills {
  private readonly config: HardwareSkillsConfig
  private looked = false
  private dir: string | undefined

  constructor(config: HardwareSkillsConfig) {
    this.config = config
  }

  private skillsDir(): string {
    if (!this.looked) {
      this.looked = true
      this.dir = locateSkillsDir(this.config)
    }
    if (!this.dir) {
      if (this.config.skillsDir) {
        throw new HardwireError("skills_unavailable", `skillsDir ${this.config.skillsDir} has no Hardwire skill files (.md)`)
      }
      throw new HardwireError(
        "skills_unavailable",
        "Could not find Hardwire's skills folder. Set the plugin option skillsDir to Hardwire's hardwire/skills folder, or set cwd to the Hardwire checkout.",
      )
    }
    return this.dir
  }

  private load(): Map<string, HardwareSkill> {
    const dir = this.skillsDir()
    let entries: string[]
    try {
      entries = fs.readdirSync(dir).filter((entry) => entry.endsWith(".md")).sort()
    } catch (error) {
      throw new HardwireError("skills_unavailable", `Could not read Hardwire skills in ${dir}: ${error instanceof Error ? error.message : String(error)}`)
    }
    const skills = new Map<string, HardwareSkill>()
    for (const entry of entries) {
      const name = path.basename(entry, ".md")
      if (!SKILL_NAME.test(name)) continue
      try {
        skills.set(name, parseSkillFile(path.join(dir, entry)))
      } catch (error) {
        if (error instanceof HardwireError) throw error
        throw new HardwireError("skill_invalid", `Could not read Hardwire skill ${entry}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (skills.size === 0) throw new HardwireError("skills_unavailable", `No Hardwire skill files found in ${dir}`)
    return skills
  }

  list(): HardwareSkillList {
    const skills = this.load()
    return {
      dir: this.skillsDir(),
      skills: [...skills.values()].map((skill) => ({
        name: skill.name,
        title: skill.title,
        when: skill.when,
        sections: Object.values(skill.sections).map((section) => ({ id: section.id, title: section.title, chars: section.text.length })),
      })),
    }
  }

  read(name: string, section?: string): string {
    if (!SKILL_NAME.test(name)) throw new HardwireError("invalid_arguments", "name must be a skill name like bare-metal or sensor-driver")
    if (section !== undefined && !SKILL_NAME.test(section)) throw new HardwireError("invalid_arguments", "section must be a section id like swd or protocol")
    const skills = this.load()
    const skill = skills.get(name)
    if (!skill) {
      throw new HardwireError("skill_unknown", `Hardwire has no skill ${JSON.stringify(name)}; available: ${[...skills.keys()].join(", ")}`)
    }
    if (section === undefined) {
      const lines = [`# ${skill.title}`, `When: ${skill.when}`, "", skill.always]
      const rows = Object.values(skill.sections)
      if (rows.length > 0) {
        lines.push("", "Sections (call hardwire_skill with name and section):")
        for (const row of rows) lines.push(`- ${name}/${row.id} — ${row.title} (${row.text.length} characters)`)
      }
      return lines.join("\n").trimEnd() + "\n"
    }
    const chosen = skill.sections[section]
    if (!chosen) {
      throw new HardwireError(
        "skill_unknown",
        `Hardwire skill ${name} has no section ${JSON.stringify(section)}; sections: ${Object.keys(skill.sections).join(", ") || "(none)"}`,
      )
    }
    const wanted: string[] = []
    for (const id of [...chosen.needs, section]) {
      if (skill.sections[id] && !wanted.includes(id)) wanted.push(id)
    }
    const parts = [`# ${skill.title} — ${chosen.title}`, skill.always]
    for (const id of wanted) parts.push(`## ${skill.sections[id].title}\n\n${skill.sections[id].text}`)
    return parts.join("\n\n").trimEnd() + "\n"
  }
}
