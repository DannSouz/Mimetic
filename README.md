# 🎧 TypeApp (STUDIO)

<p align="left">
  <img src="static/typeapp_icon.png" alt="TypeApp Icon" width="76" />
</p>

Aplicativo web **100% local**, gratuito e sem dependências externas (apenas **Python 3 stdlib + SQLite + HTML/CSS/JS**) para estudar inglês **ouvindo, digitando e praticando shadowing junto com vídeos reais** — inspirado na mecânica do [Typtation](https://typtation.com), com identidade visual pastel feminina (rosa-blush, berry e lilás).

---

## ✨ Recursos Principais

- **Catálogo pronto + Importação ilimitada:**
  - **19 vídeos iniciais** (492 frases sincronizadas) incluindo cenas de *Friends*, animações *Disney/Pixar*, *BBC Learning English* e conversas do dia a dia.
  - **Busca direta no YouTube** dentro do app + importação por link com extração automática de legendas.
  - Upload de **arquivos locais** (`.mp4`, `.webm`, `.mp3`, `.wav`) + legendas `.srt` / `.vtt`.
  - Criação de **aulas 100% offline** com síntese de voz (*Web Speech API*).
- **5 modos de estudo na tela de prática:**
  1. **Tap to Arrange:** toque nas palavras embaralhadas na ordem em que ouve.
  2. **Common words** *(padrão, `0.75x`)*: digite as palavras do dia a dia enquanto termos menos comuns ficam visíveis.
  3. **Every word** *(`1x`)*: digitação completa letra por letra com feedback instantâneo (verde na palavra ativa, branco ao concluir, vermelho no erro sem precisar de `Backspace`) e barra gentil *"Se travar, tudo bem conferir a resposta"*.
  4. **Dictation:** escreva a frase inteira e receba correção estilo caneta vermelha (diff LCS: riscado com forma correta acima + carets `∧` agrupados para palavras faltantes).
  5. **Shadowing (100% liberado localmente):** ouça o modelo, fale no microfone, receba notas de **Pronunciation** e **Fluency**, dicas fonéticas clicáveis, reprodução da própria voz, modo *"Ocultar legenda"* e *"Repetir até passar (75+)"*.
- **Player limpo sem spoilers:** `youtube-nocookie.com` + desativação ativa de legendas nativas + camada de clique que preserva o foco do teclado + pausa automática por frase com respiro de `1,3s`.
- **Caderno de Ditado Progressivo (A4):** começa limpo (sem spoilers de frases futuras), registra automaticamente palavras erradas/reveladas em vermelho (`∧`) com contador de repetições (`↻`), suporta marca-texto amarelo, anotações pessoais, botão **"Refazer só linhas com erro"** e impressão em **A4**.
- **Vocabulário (Revisão Espaçada + Active Recall):** flashcards com pronúncia, campo para recordar antes de ver a tradução e níveis de domínio persistidos no SQLite.
- **Execução estilo aplicativo nativo no Windows:** lançador silencioso (`launch_typeapp.vbs` + `launch_typeapp.ps1`) que sobe o servidor sob demanda em `--auto-shutdown`, abre em janela limpa (`--app`) e encerra o servidor automaticamente ao fechar a janela.

---

## 🚀 Como Executar

### Pré-requisitos
- **Python 3.10+** (nenhum pacote `pip` externo é necessário — usa apenas biblioteca padrão).
- Navegador **Microsoft Edge** ou **Google Chrome** (recomendado para suporte completo à *Web Speech API*).

### Início Rápido (Windows)
- **Modo aplicativo (sem janela de terminal, desliga sozinho ao fechar):** dê duplo clique em **`launch_typeapp.vbs`**.
- **Modo terminal:** dê duplo clique em **`start.bat`** ou execute:
  ```powershell
  python server.py
  ```
- Acesse: **`http://localhost:8765`**

> Na primeira execução, o banco local `data/typtation_local.db` é criado e populado automaticamente com o catálogo inicial.

---

## ⌨️ Atalhos de Teclado

| Tecla | Ação |
| :--- | :--- |
| `Esc` | Play / Pause da frase atual |
| `Tab` *(segurar)* | Revelar resposta em âmbar (inclusive sobre letras erradas) |
| `Enter` *(segurar)* | Ver tradução em português *(no modo Dictation: corrigir / próxima linha)* |
| `←` / `→` | Frase anterior / Próxima frase |
| `Pular espaço` | Ligado por padrão — avança automaticamente entre palavras |

---

## 🗂️ Estrutura do Projeto

```text
TypeApp/
├── server.py              # Servidor HTTP multithread + SQLite + YouTube captions/search + auto-shutdown
├── start.bat              # Lançador via terminal (Windows)
├── launch_typeapp.vbs     # Lançador silencioso sem janela de console
├── launch_typeapp.ps1     # Inicia server.py --auto-shutdown e abre em janela --app
├── static/
│   ├── index.html         # SPA principal (Explorar, Caderno, Vocabulário, Método, Estudo)
│   ├── app.js             # Roteador, i18n (PT-BR/EN), catálogo, modais, SoundFX e heartbeat
│   ├── player.js          # Player unificado (YouTube/Local/TTS) e os 5 modos de estudo
│   ├── study_tools.js     # Diff LCS caneta vermelha, Caderno A4 e Vocabulário SRS
│   ├── styles.css         # Visual pastel rosa-blush/lilás + folha de impressão A4
│   ├── typeapp.ico        # Ícone multi-resolução (16px–256px) para atalho Windows
│   └── typeapp_icon.png   # Favicon e ícone em alta resolução
└── data/                  # Criado automaticamente em runtime (ignorado no Git)
```
