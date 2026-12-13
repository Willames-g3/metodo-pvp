# Método PVP — Sistema de Consultoria

Sistema web leve que substitui as planilhas do Método PVP (Pré-Vendas, Vendas e Pós-Vendas).

## Quem usa o quê

| Perfil | O que faz |
|---|---|
| **Consultor** (você) | Cadastra clientes, edita o Método, cria formulários, escreve os objetivos do cliente e gera a **trilha personalizada com IA**, preenche as ferramentas (Grid, GUT, Nine Box…) |
| **Administrador da empresa** | Vê o **Painel** (progresso, atrasos, maturidade, GUT, respostas), cadastra colaboradores (e-mail, cargo, função, departamento), distribui tarefas, envia formulários, preenche AS IS / RACI / KPIs |
| **Colaborador** | Responde aos formulários e atualiza as tarefas atribuídas a ele |

## O que já vem pronto

- **Método PVP**, Fases 0 a 5, com etapas, entregáveis e semanas (editável em *Método*). As Fases 4 e 5 foram montadas a partir das menções nas planilhas; revise.
- **9 ferramentas** com os mesmos cálculos das planilhas: Grid de Maturidade (com radar), Matriz GUT (score e ranking), Funil AS IS (conversões), RACI (alerta de atividade órfã ou duplicada), Matriz de Competências (gap e prioridade), Nine Box (quadrante, recomendação e grade visual), Funil TO BE (projeção e comparação), Funções × Pessoas, KPIs por etapa.
- **3 formulários** para os colaboradores: Entrevista estruturada, Checklist de coleta documental, Autoavaliação de competências.
- **Trilha com IA**: o Claude lê o método, os objetivos que você escreveu, a equipe e as ferramentas já preenchidas. Com isso monta as tarefas por fase, com prioridade, justificativa, departamento e prazo.

## Rodar no computador

Requer Node.js 20 ou superior.

```bash
npm install
```

```bash
ANTHROPIC_API_KEY=sua-chave ADMIN_EMAIL=voce@email.com ADMIN_PASSWORD=sua-senha npm start
```

Abra http://localhost:3000. Sem `ADMIN_EMAIL`/`ADMIN_PASSWORD`, o acesso inicial é `consultor@exemplo.com` / `trocar123`.

## Colocar no ar

Qualquer hospedagem Node com **disco persistente** (o banco é um arquivo SQLite), por exemplo Railway ou Render:

1. Suba esta pasta para um repositório no GitHub.
2. Crie o serviço apontando para o repositório. Comando de start: `npm start`.
3. Adicione um volume/disco e defina `DB_PATH` dentro dele (ex.: `/data/consultoria.db`).
4. Configure as variáveis do `.env.example`, principalmente `ANTHROPIC_API_KEY`, `SESSION_SECRET` e `BASE_URL`.

## Convites

Ao cadastrar alguém, o sistema gera um link de convite (botão *Copiar link* na aba Equipe). Envie por e-mail ou WhatsApp; a pessoa cria a própria senha. O envio automático por e-mail ainda não está integrado.
