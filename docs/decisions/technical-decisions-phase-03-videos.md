---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-21
scope_description: "Backend da Fase 03 do StreamTube: upload multipart direto ao storage S3/MinIO, processamento assíncrono de vídeos, worker FFmpeg, streaming/download e ciclo de status."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — API NestJS, persistência PostgreSQL, integração S3/MinIO, fila e worker de processamento.
- `next-frontend/` — fora do escopo desta fase, conforme o enunciado. O backend expõe contratos para iniciar, enviar e concluir uploads; não será implementada interface de upload nesta fase.

## TD-01: Tecnologia da fila de processamento

**Scope:** Backend / Infra

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** A API precisa delegar o processamento pesado de vídeos a um worker separado. A fila deve persistir jobs, suportar retry, backoff, recuperação após reinício e execução distribuída. O projeto já usa NestJS 11 e Docker Compose; PostgreSQL é o banco de domínio, mas não há broker configurado.

**Options:**

### Option A: BullMQ + Redis

Fila Node.js/TypeScript baseada em Redis, com integração oficial `@nestjs/bullmq`. Suporta produtores e workers em processos separados, retries, backoff, concorrência, eventos e recuperação de jobs stalled.

- **Pros:** Integração documentada para NestJS; API TypeScript; worker separado sem acoplar processamento à API; retries/backoff e concorrência nativos; Redis é serviço simples de operar no Compose.
- **Cons:** Adiciona Redis à infraestrutura; exige política de persistência e memória adequada; entrega at-least-once exige processadores idempotentes.

### Option B: RabbitMQ

Broker AMQP com exchanges, filas, acknowledgements e roteamento.

- **Pros:** Broker maduro, roteamento flexível, acknowledgements explícitos e interoperabilidade entre linguagens.
- **Cons:** Mais conceitos e configuração operacional do que a fase precisa; integração NestJS menos direta que BullMQ para jobs TypeScript; retries e dead-letter exigem configuração adicional.

### Option C: PostgreSQL como fila

Persistência de jobs em tabelas próprias ou extensão dedicada, usando o banco já existente.

- **Pros:** Evita um serviço adicional; transações podem coordenar dados de domínio e publicação de jobs.
- **Cons:** Exige implementar ou adotar mecanismo de locking, concorrência, retry, visibilidade e recuperação; aumenta acoplamento entre carga de jobs e banco transacional; não é o caminho de integração nativo previsto pelo ecossistema NestJS.

**Recommendation:** Option A (BullMQ + Redis). É a opção com integração NestJS mais direta e fornece os mecanismos necessários sem implementar infraestrutura de fila própria. A API apenas publica o job; um container worker independente consome. O processamento será idempotente porque BullMQ trabalha com entrega at-least-once. Redis terá volume persistente e política `noeviction` no ambiente local.

**Decision:** A (BullMQ + Redis).

**Libraries:** `@nestjs/bullmq`, `bullmq`.

**Official references:**
- NestJS Queues: https://docs.nestjs.com/techniques/queues
- BullMQ NestJS integration: https://docs.bullmq.io/guide/nestjs/
- BullMQ production guidance: https://docs.bullmq.io/guide/going-to-production

---

## TD-02: Estratégia de upload de arquivos de até 10GB

**Scope:** Cross-layer (contrato API ↔ cliente ↔ object storage)

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** O arquivo não pode atravessar a API em uma única requisição nem ser mantido em memória ou disco temporário da API. O enunciado determina storage S3 compatível e MinIO local. O upload precisa suportar arquivos grandes e falhas de rede sem reiniciar o envio completo.

**Options:**

### Option A: Upload multipart direto ao S3/MinIO com URLs pré-assinadas

A API cria o registro do vídeo como rascunho, inicia um multipart upload no storage e emite URLs pré-assinadas para cada parte. O cliente envia as partes diretamente ao storage e chama a API para concluir o upload. A API valida as partes, conclui o multipart e publica o job de processamento.

- **Pros:** O tráfego do arquivo não passa pela API; permite paralelismo e retomada por partes; credenciais do storage não são expostas; compatível com S3 e MinIO.
- **Cons:** Fluxo com mais endpoints e estados; precisa controlar uploadId, ETags, expiração e abort de uploads incompletos; tamanho mínimo de parte e limites do provedor precisam ser respeitados.

### Option B: Upload multipart encaminhado pela API

A API recebe o arquivo em partes e encaminha cada parte ao storage.

- **Pros:** Cliente conhece apenas a API; validação centralizada.
- **Cons:** Todo o tráfego e conexões passam pela API, consumindo banda, sockets e recursos; maior superfície para timeouts e pressão de memória; contraria o objetivo de não impactar a performance da API.

### Option C: Upload único com URL pré-assinada (PutObject)

A API emite uma URL para um único PUT diretamente ao storage.

- **Pros:** Fluxo simples e pouco código.
- **Cons:** Não oferece retomada granular; falha próxima ao fim exige reenviar o arquivo; não é a estratégia mais resiliente para arquivos de até 10GB.

**Recommendation:** Option A. Multipart direto ao storage é a estratégia que atende o limite de 10GB sem usar a API como proxy do arquivo e permite repetir apenas partes que falharem. A API mantém o controle do ciclo de vida e nunca recebe o conteúdo binário.

**Decision:** A (multipart direto ao S3/MinIO com URLs pré-assinadas).

**Libraries:** `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`.

**Official references:**
- AWS SDK for JavaScript v3 — S3 multipart upload: https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/migrate-s3.html
- AWS SDK v3 presigner: https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/Package/-aws-sdk-s3-request-presigner/

---

## TD-03: Execução do worker e processamento de mídia

**Scope:** Backend / Infra

**Capability:** Serviço de processamento em segundo plano (filas); Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Context:** A extração de metadados e geração de thumbnail consomem CPU e podem demorar. Não devem executar no ciclo HTTP da API. O enunciado indica FFmpeg/ffprobe e exige worker separado.

**Options:**

### Option A: Worker NestJS em container/processo separado, com FFmpeg e ffprobe

Um módulo de aplicação NestJS independente inicializa o contexto necessário, registra o consumidor BullMQ e executa FFprobe para metadados/duração e FFmpeg para extrair um frame e gerar thumbnail. O worker atualiza o status e os metadados no PostgreSQL e grava thumbnail no S3/MinIO.

- **Pros:** Reutiliza módulos, providers, entidades e configuração NestJS; isolamento de CPU e ciclo de vida da API; ferramentas de mídia consolidadas; escala do worker independente.
- **Cons:** Imagem Docker do worker precisa conter FFmpeg/ffprobe; consumo de CPU precisa ser limitado por concorrência; jobs devem ser idempotentes.

### Option B: Worker Node.js sem NestJS

Processo BullMQ independente com serviços e clientes construídos manualmente.

- **Pros:** Menor bootstrap e menor acoplamento ao framework.
- **Cons:** Duplica configuração, clientes e acesso a repositórios; aumenta divergência entre API e worker.

**Recommendation:** Option A. O worker será um serviço Docker separado, compartilhando o código de domínio e a configuração do backend, mas com entrypoint próprio. A concorrência inicial será conservadora e configurável. Cada job verifica o estado do vídeo antes de processar e só marca READY após persistir metadados e thumbnail.

**Decision:** A (worker NestJS separado com FFmpeg/ffprobe).

**Libraries / runtime:** `ffmpeg` e `ffprobe` instalados na imagem do worker; BullMQ para consumo da fila.

**References:**
- BullMQ NestJS integration: https://docs.bullmq.io/guide/nestjs/
- FFmpeg documentation: https://ffmpeg.org/documentation.html

---

## TD-04: Streaming e download

**Scope:** Backend / Cross-layer

**Capability:** Reprodução via streaming (sem necessidade de download completo); Download do vídeo pelo usuário; URL única por vídeo, sem conflito com outros vídeos

**Context:** O storage deve permanecer privado. A reprodução precisa permitir leitura parcial e busca no vídeo, e o download deve usar o mesmo objeto sem carregar o arquivo inteiro na API. A arquitetura do projeto prevê acesso do cliente ao object storage.

**Options:**

### Option A: URLs GET pré-assinadas para o objeto privado

A API autoriza o acesso e retorna uma URL temporária para o objeto. O cliente lê diretamente do S3/MinIO; o storage atende cabeçalhos Range e entrega 206 Partial Content.

- **Pros:** O tráfego de vídeo não atravessa a API; escala melhor; S3 suporta leitura parcial; API mantém o bucket privado.
- **Cons:** URL temporária pode ser compartilhada enquanto válida; o cliente precisa alcançar o endpoint do storage; exige configuração CORS e URL pública/endereço externo do MinIO corretamente anunciado.

### Option B: Proxy de streaming pela API

A API lê o objeto e encaminha o stream, implementando Range, 206, Content-Range e 416.

- **Pros:** Domínio do host do vídeo centralizado; não expõe endpoint do storage; autorização e auditoria podem ocorrer a cada requisição.
- **Cons:** Todo o tráfego passa pela API, consumindo banda e conexões; exige implementação cuidadosa de backpressure e cancelamento.

**Recommendation:** Option A. O projeto já define que o frontend faz streaming do object storage. URLs GET pré-assinadas de curta duração preservam o bucket privado e evitam transformar a API em proxy de arquivos. O storage deve aceitar requisições Range; o cliente deve usar a URL assinada para reprodução e download. A API não promete 206 próprio: o S3/MinIO entrega a resposta parcial ao cliente.

**Decision:** A (GET pré-assinado direto ao storage, com suporte a Range).

**Libraries:** `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`.

**Official references:**
- AWS SDK v3 presigner: https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/Package/-aws-sdk-s3-request-presigner/
- HTTP Range requests: https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Range_requests

---

## TD-05: Identificador público, ciclo de status e falhas

**Scope:** Backend

**Capability:** Pré-cadastro automático do vídeo como rascunho ao iniciar o upload; URL única por vídeo, sem conflito com outros vídeos

**Context:** O vídeo precisa existir no banco antes de o upload começar, para permitir rastreio, autorização por canal e recuperação de falhas. O identificador público não deve depender do título nem revelar IDs sequenciais.

**Options:**

### Option A: UUID público + estados persistidos

Gerar UUID no pré-cadastro e usar esse identificador nas rotas públicas. Estados: `DRAFT` (upload criado/incompleto), `PROCESSING` (multipart concluído e job publicado), `READY` (metadados e thumbnail persistidos), `FAILED` (falha definitiva após retries).

- **Pros:** Unicidade garantida pelo formato e restrição única no banco; não depende de título; ciclo de vida explícito e consultável.
- **Cons:** UUID é menos legível; estados e transições precisam ser protegidos contra chamadas repetidas.

### Option B: Slug derivado do título

Gerar URL a partir do título e acrescentar sufixo quando houver colisão.

- **Pros:** URLs legíveis.
- **Cons:** Título pode mudar; exige normalização e tratamento de concorrência; não é adequado como identificador primário no fluxo de upload antes de o título estar definido.

**Recommendation:** Option A. O identificador público será UUID gerado no servidor e protegido por índice UNIQUE. O status DRAFT é criado antes do upload. Após CompleteMultipartUpload, a API muda para PROCESSING e publica um job com ID determinístico por vídeo. O worker é idempotente; retries usam backoff exponencial limitado. Após esgotar tentativas, o status passa para FAILED e a falha fica registrada sem expor detalhes internos ao cliente. Uploads multipart abandonados são abortados por rotina de limpeza.

**Decision:** A (UUID público e ciclo DRAFT → PROCESSING → READY | FAILED).

**Libraries:** —.

---


---

## TD-06: Consistência entre persistência do vídeo e publicação do job

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas); Processamento automático do vídeo após upload

**Context:** Ao concluir o multipart upload, a aplicação precisa persistir o novo estado do vídeo e publicar um job no Redis. PostgreSQL e Redis não participam da mesma transação. Se a API cair entre o commit no banco e o publish, o vídeo pode ficar em PROCESSING sem job; se publicar antes do commit, o worker pode receber um job para um estado que não foi persistido.

**Options:**

### Option A: Publicação direta após atualizar o vídeo

Atualizar o vídeo no PostgreSQL e chamar `Queue.add()` logo depois. Em caso de falha, permitir que o cliente repita a conclusão.

- **Pros:** Implementação simples e poucos componentes.
- **Cons:** A janela entre commit e publish continua existindo; retry do cliente não resolve queda definitiva após o commit; exige reconciliação adicional para encontrar vídeos sem job.

### Option B: Transactional Outbox no PostgreSQL

Na mesma transação que altera o vídeo para PROCESSING, gravar um evento pendente em uma tabela outbox. Um dispatcher publica eventos pendentes no BullMQ e marca cada evento como publicado. A publicação é idempotente por eventId/videoId; o worker também é idempotente.

- **Pros:** O estado do vídeo e a intenção de publicar o job são persistidos atomicamente; falhas do Redis não perdem o trabalho; eventos podem ser republicados após recuperação.
- **Cons:** Adiciona tabela, dispatcher e política de retry/limpeza; entrega continua sendo at-least-once, então consumidor deve ser idempotente.

**Recommendation:** Option B. A operação envolve gravação em dois sistemas sem transação distribuída. O Outbox evita a janela de dual-write e permite recuperar a publicação após indisponibilidade do Redis. O dispatcher pode executar no processo da API como provider dedicado; o processamento de mídia continua isolado no container worker.

**Decision:** B (Transactional Outbox no PostgreSQL + dispatcher para BullMQ).

**Libraries:** TypeORM já existente; `@nestjs/bullmq` e `bullmq` para publicação/consumo.

**Official reference:**
- AWS Prescriptive Guidance — Transactional outbox pattern: https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html


## Decisions Summary

| ID | Decision | Choice |
|----|----------|--------|
| TD-01 | Queue technology | BullMQ + Redis |
| TD-02 | Large upload strategy | Multipart direct-to-storage with presigned URLs |
| TD-03 | Worker and media processing | Separate NestJS worker container + FFmpeg/ffprobe |
| TD-04 | Streaming and download | Short-lived presigned GET URLs; storage serves Range requests |
| TD-05 | Public identifier and status lifecycle | UUID + DRAFT → PROCESSING → READY / FAILED |
| TD-06 | DB-to-queue consistency | Transactional Outbox + BullMQ dispatcher |

## Constraints inherited from the project

- S3-compatible object storage is fixed by the assignment; local development uses MinIO and production can use S3.
- The feature is backend-only in this phase; `next-frontend/` remains out of scope.
- All inter-container connections use Docker Compose service names, never `localhost`.
- Existing auth, users, channels, PostgreSQL, migrations, validation filters, and error response conventions must be preserved.
- No video binary payload is accepted or buffered by the NestJS API.

