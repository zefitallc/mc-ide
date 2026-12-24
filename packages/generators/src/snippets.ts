/**
 * Заготовки кода: готовые куски, которые копируются в проект.
 *
 * Заготовка — это не файл проекта, а текст, который пользователь
 * вставляет сам и правит под себя. Поэтому здесь нет записи на диск:
 * модуль только готовит код, а вставку и сохранение делает панель
 * заготовок в интерфейсе.
 *
 * Код проверяется сборкой: generate-check кладёт все заготовки проекта
 * в src/main/java и запускает `gradlew build`, так что заготовка,
 * которая не компилируется, ломает самопроверку генератора.
 *
 * Один и тот же код описан для обоих загрузчиков: тело класса у
 * заготовок на Minecraft-API общее, различаются только импорты,
 * регистрация (Fabric — в статическом поле, NeoForge — событием
 * RegisterEvent) и подписка на события. Чтобы правка не разъехалась,
 * одинаковые части пишутся один раз через `same()`.
 *
 * Плагины описаны отдельным списком: у них другой API (Bukkit, а не
 * Minecraft), нет загрузчика как такового, и код для всех четырёх
 * ядер один — различаются только артефакты api в Gradle, а они лежат
 * в PLUGIN_CORES. Общими остаются только сборка класса целиком
 * (`renderClass`) и подстановки `{{id}}`/`{{modId}}`/`{{basePackage}}`.
 *
 * Датапак заготовок не получает вовсе: там нет Java, а отрывок
 * mcfunction панель заготовок писать не умеет.
 */
import { identifierRefFor, isPluginLoader, type LoaderId } from "@mc-ide/core";

/** Код отдельно для каждого загрузчика. */
type ByLoader<T = string> = { fabric: T; neoforge: T };

/** Одинаковый текст для обоих загрузчиков. */
function same<T extends string | string[]>(text: T): ByLoader<T> {
  return { fabric: text, neoforge: text };
}

export type SnippetSpec = {
  /** Идентификатор: он же ключ в списке и в файле заготовок. */
  id: string;
  title: string;
  /** Группа раскрывающегося списка в панели заготовок. */
  group: string;
  /** Что делает код — одной строкой в интерфейсе. */
  description: string;
  /** Имя класса в коде и имя файла при вставке в проект. */
  className: string;
  /** Общие импорты Minecraft-API. */
  imports: string[];
  /** Дополнительные импорты загрузчика. */
  loaderImports: ByLoader<string[]>;
  /** Инициализация полей класса (регистрация). */
  init: ByLoader<string[]>;
  /** Подписка на события или вход в загрузчик. */
  wiring: ByLoader<string[]>;
  /**
   * Что дописать в объявление класса сверх имени.
   *
   * Обычно это `implements`/`extends`, причём `extends` пишется
   * вместе с базовым классом здесь же: отдельного поля нет, потому
   * что заготовка либо наследуется от одного класса, либо реализует
   * интерфейсы, но не то и другое сразу.
   */
  header: ByLoader<string>;
  /** Тело класса: поля и методы. */
  body: ByLoader<string[]>;
  /**
   * Требуется ли файлу блокстейт. У блока с состояниями без него
   * игра упадёт при загрузке мира, и панель об этом предупреждает.
   */
  needsBlockstate?: boolean;
  /**
   * Куда класть файл заготовки: "main" или "client".
   *
   * Нужен коду с обращениями к net.minecraft.client. Такой код не
   * компилируется в src/main/java, где в classpath серверная часть
   * игры: Fabric и NeoForge разносят клиент по отдельному source set,
   * и заготовка в общем каталоге ломала бы `gradlew build`. Не
   * указан — значит main.
   */
  sourceSet?: "main" | "client";
};

/**
 * Заготовка серверного плагина.
 *
 * Отличается от модовой отсутствием разбивки по загрузчикам: код один
 * для Paper, Spigot, Purpur и Folia, потому что общее у них не только
 * API, но и смысл — Bukkit. `imports` дополняются `pluginImports`, а
 * сборка класса идёт через ту же `renderClass`, что и у модов.
 */
export type PluginSnippetSpec = {
  id: string;
  title: string;
  group: string;
  description: string;
  className: string;
  imports: string[];
  /** Дополнительные импорты Bukkit API. */
  pluginImports: string[];
  /** Инициализация полей класса. */
  init: string[];
  /** Подписка на события или вход в жизненный цикл. */
  wiring: string[];
  /** Что дописать в объявление класса сверх имени. */
  header: string;
  /** Тело класса: поля и методы. */
  body: string[];
};

/** Заготовка, готовая к вставке в проект. */
export type Snippet = {
  id: string;
  title: string;
  group: string;
  description: string;
  /** Имя класса и файла: их нажатие и вставляет код в проект. */
  className: string;
  code: string;
  /** Требуется ли блокстейт — панель предупреждает об этом. */
  needsBlockstate: boolean;
  /**
   * Куда класть файл заготовки: src/main/java или src/client/java.
   * У плагинов всегда main — Bukkit один для всех ядер.
   */
  sourceSet: "main" | "client";
};

/**
 * Группы в том порядке, в каком они идут в панели.
 *
 * «Служебное» нужно плагинам: настройки и права — это Bukkit, а не
 * Minecraft API, и в модовой набор они не попадают. Список общий для
 * обоих случаев, лишние группы просто остаются пустыми.
 */
export const SNIPPET_GROUPS = [
  "Блоки",
  "Предметы",
  "События",
  "Команды",
  "Служебное",
] as const;

/** Версия не ниже указанной. Тот же разбор, что в элементах. */
/**
 * Версия не ниже указанной.
 *
 * Третий аргумент — патч: он нужен для версий вида 1.21.5, где
 * изменение пришло с патча, а не с минорной части. Без него
 * сравнение 1.21.5 с 1.21.5 давало бы «не ниже» и наоборот.
 */
function versionAtLeast(gameVersion: string, major: number, minor: number, patch = 0): boolean {
  const [rawMajor = "0", rawMinor = "0", rawPatch = "0"] = gameVersion.split(".");
  const current = [
    Number.parseInt(rawMajor, 10),
    Number.parseInt(rawMinor, 10),
    Number.parseInt(rawPatch, 10),
  ];
  const target = [major, minor, patch];
  for (let index = 0; index < target.length; index++) {
    const have = current[index] ?? 0;
    const want = target[index]!;
    if (have > want) return true;
    if (have < want) return false;
  }
  return true;
}

/** Выражение, строящее id ресурса: переименования меняют и его вид. */
function idExpr(gameVersion: string, modId: string, name: string): string {
  const id = identifierRefFor(gameVersion);
  return versionAtLeast(gameVersion, 1, 21)
    ? `${id.className}.fromNamespaceAndPath("${modId}", "${name}")`
    : `new ${id.className}("${modId}", "${name}")`;
}

// --- Заготовки -------------------------------------------------------------

const SPECS: SnippetSpec[] = [
  {
    id: "melting-block",
    title: "Блок, который тает",
    group: "Блоки",
    description:
      "Блок со счётчиком состояний: каждые 4 тика становится «слабее», на нуле исчезает.",
    className: "MeltingBlock",
    needsBlockstate: true,
    imports: [
      "net.minecraft.core.BlockPos",
      "net.minecraft.server.level.ServerLevel",
      "net.minecraft.util.RandomSource",
      "net.minecraft.world.level.block.Block",
      "net.minecraft.world.level.block.state.BlockBehaviour",
      "net.minecraft.world.level.block.state.BlockState",
      "net.minecraft.world.level.block.state.StateDefinition",
      "net.minecraft.world.level.block.state.properties.IntegerProperty",
    ],
    loaderImports: {
      fabric: [
        "net.minecraft.core.Registry",
        "net.minecraft.core.registries.BuiltInRegistries",
        "net.minecraft.world.item.BlockItem",
        "net.minecraft.world.item.Item",
      ],
      neoforge: [
        "net.minecraft.core.registries.Registries",
        "net.minecraft.world.item.BlockItem",
        "net.minecraft.world.item.Item",
        "net.neoforged.bus.api.SubscribeEvent",
        "net.neoforged.fml.common.EventBusSubscriber",
        "net.neoforged.neoforge.registries.RegisterEvent",
      ],
    },
    init: {
      fabric: [
        "\tpublic static final Block BLOCK = Registry.register(",
        "\t\tBuiltInRegistries.BLOCK,",
        "\t\t{{id}},",
        "\t\tnew MeltingBlock(BlockBehaviour.Properties.of().strength(0.5F).sound(",
        "\t\t\tnet.minecraft.world.level.block.SoundType.GLASS)));",
        "",
        "\tpublic static final Item BLOCK_ITEM = Registry.register(",
        "\t\tBuiltInRegistries.ITEM,",
        "\t\t{{id}},",
        "\t\tnew BlockItem(BLOCK, new Item.Properties()));",
      ],
      neoforge: [
        "\tpublic static final Block BLOCK = new MeltingBlock(",
        "\t\tBlockBehaviour.Properties.of().strength(0.5F).sound(",
        "\t\t\tnet.minecraft.world.level.block.SoundType.GLASS));",
        "",
        "\tpublic static final Item BLOCK_ITEM = new BlockItem(BLOCK, new Item.Properties());",
      ],
    },
    wiring: {
      fabric: [],
      neoforge: [
        "\t@SubscribeEvent",
        "\tpublic static void onRegister(RegisterEvent event) {",
        "\t\tevent.register(Registries.BLOCK, helper -> helper.register({{id}}, BLOCK));",
        "\t\tevent.register(Registries.ITEM, helper -> helper.register({{id}}, BLOCK_ITEM));",
        "\t}",
      ],
    },
    header: same(" extends Block"),
    body: same([
      "\t/** Сколько тиков (50 тиков — секунда) блок держится на месте. */",
      "\tpublic static final int LIFETIME_TICKS = 8 * 50;",
      "",
      "\tpublic static final IntegerProperty AGE = IntegerProperty.create(\"age\", 0, LIFETIME_TICKS);",
      "",
      "\tpublic MeltingBlock(Properties properties) {",
      "\t\tsuper(properties);",
      "\t\t// stateDefinition у Block — protected final, обращение из",
      "\t\t// конструктора подкласса законно. Любой другой блок с",
      "\t\t// состояниями объявляется так же.",
      "\t\tregisterDefaultState(stateDefinition.any().setValue(AGE, 0));",
      "\t}",
      "",
      "\t@Override",
      "\tprotected void createBlockStateDefinition(StateDefinition.Builder<Block, BlockState> builder) {",
      "\t\tbuilder.add(AGE);",
      "\t}",
      "",
      "\t@Override",
      "\tprotected void tick(BlockState state, ServerLevel level, BlockPos pos, RandomSource random) {",
      "\t\tint age = state.getValue(AGE);",
      "\t\tif (age >= LIFETIME_TICKS) {",
      "\t\t\t// false — без выпадения: иначе понадобится ещё и таблица loot.",
      "\t\t\tlevel.destroyBlock(pos, false);",
      "\t\t\treturn;",
      "\t\t}",
      "\t\t// UPDATE_ALL — константа Block: сообщает соседям, что изменилось",
      "\t\t// всё состояние, а не одно значение.",
      "\t\tlevel.setBlock(pos, state.setValue(AGE, age + 1), Block.UPDATE_ALL);",
      "\t}",
    ]),
  },
  {
    id: "simple-bow",
    title: "Лук",
    group: "Предметы",
    description: "Предмет с зарядом: чем дольше держишь, тем дальше летит стрела.",
    className: "SimpleBow",
    imports: [
      "net.minecraft.core.BlockPos",
      "net.minecraft.sounds.SoundEvents",
      "net.minecraft.sounds.SoundSource",
      "net.minecraft.util.Mth",
      "net.minecraft.world.InteractionHand",
      "net.minecraft.world.InteractionResult",
      "net.minecraft.world.entity.LivingEntity",
      "net.minecraft.world.entity.player.Player",
      "net.minecraft.world.entity.projectile.arrow.AbstractArrow",
      "net.minecraft.world.item.Item",
      "net.minecraft.world.item.ItemStack",
      "net.minecraft.world.item.Items",
      "net.minecraft.world.level.Level",
    ],
    loaderImports: {
      fabric: [
        "net.minecraft.core.Registry",
        "net.minecraft.core.registries.BuiltInRegistries",
      ],
      neoforge: [
        "net.minecraft.core.registries.Registries",
        "net.neoforged.bus.api.SubscribeEvent",
        "net.neoforged.fml.common.EventBusSubscriber",
        "net.neoforged.neoforge.registries.RegisterEvent",
      ],
    },
    init: {
      fabric: [
        "\tpublic static final Item BOW = Registry.register(",
        "\t\tBuiltInRegistries.ITEM,",
        "\t\t{{id}},",
        "\t\tnew SimpleBow(new Item.Properties().stacksTo(1)));",
      ],
      neoforge: [
        "\tpublic static final Item BOW = new SimpleBow(new Item.Properties().stacksTo(1));",
      ],
    },
    wiring: {
      fabric: [],
      neoforge: [
        "\t@SubscribeEvent",
        "\tpublic static void onRegister(RegisterEvent event) {",
        "\t\tevent.register(Registries.ITEM, helper -> helper.register({{id}}, BOW));",
        "\t}",
      ],
    },
    header: same(" extends Item"),
    body: same([
      "\tpublic SimpleBow(Properties properties) {",
      "\t\tsuper(properties);",
      "\t}",
      "",
      "\t@Override",
      "\tpublic int getUseDuration(ItemStack stack, LivingEntity entity) {",
      "\t\t// Полминуты — потолок заряда.",
      "\t\treturn 20 * 30;",
      "\t}",
      "",
      "\t@Override",
      "\tpublic InteractionResult use(Level level, Player player, InteractionHand hand) {",
      "\t\t// startUsingItem переводит предмет в режим использования:",
      "\t\t// именно из него вызывается releaseUsing при отпускании.",
      "\t\t// Метод принимает руку, а не стек: сам предмет игрок берёт",
      "\t\t// из этой руки, и передавать стек не нужно.",
      "\t\tplayer.startUsingItem(hand);",
      "\t\t// На клиенте предмет начинает натягиваться сразу, на сервере —",
      "\t\t// только после отправки пакета: иначе звук играл бы дважды.",
      "\t\tif (level.isClientSide()) {",
      "\t\t\treturn InteractionResult.SUCCESS;",
      "\t\t}",
      "\t\treturn InteractionResult.SUCCESS_SERVER;",
      "\t}",
      "",
      "\t@Override",
      "\tpublic boolean releaseUsing(",
      "\t\tItemStack stack, Level level, LivingEntity entity, int ticksUsing",
      "\t) {",
      "\t\t// Стрелу выпускает только сервер: на клиенте сущность была бы",
      "\t\t// создана дважды, и игрок увидел бы по две стрелы.",
      "\t\tif (level.isClientSide() || !(entity instanceof Player player)) {",
      "\t\t\treturn false;",
      "\t\t}",
      "\t\tint chargeTicks = 20 * 30 - Math.max(0, ticksUsing);",
      "\t\tfloat power = Mth.clamp(0.1F + 0.9F * chargeTicks / (20 * 30), 0.1F, 1.0F);",
      "",
      "\t\t// Стрела остаётся ванильной, но получает силу выстрела лука:",
      "\t\t// так видно разницу между слабым и полным зарядом.",
      "\t\t// Два стека — сама стрелка и предмет, который она подберёт.",
      "\t\tAbstractArrow arrow = new net.minecraft.world.entity.projectile.arrow.Arrow(",
      "\t\t\tlevel, player, new ItemStack(Items.ARROW), new ItemStack(Items.ARROW)",
      "\t\t);",
      "\t\tarrow.shootFromRotation(player, player.getXRot(), player.getYRot(), 0, power, 1.0F);",
      "\t\tlevel.addFreshEntity(arrow);",
      "\t\tlevel.playSound(",
      "\t\t\tnull,",
      "\t\t\tplayer.blockPosition(),",
      "\t\t\tSoundEvents.ARROW_SHOOT,",
      "\t\t\tSoundSource.PLAYERS,",
      "\t\t\t1.0F,",
      "\t\t\t1.0F",
      "\t\t);",
      "\t\treturn true;",
      "\t}",
    ]),
  },
  {
    id: "firework-launcher",
    title: "Фейерверк",
    group: "Предметы",
    description: "Предмет, запускающий ракету с заданным эффектом взрыва.",
    className: "FireworkLauncher",
    imports: [
      "it.unimi.dsi.fastutil.ints.IntList",
      "net.minecraft.core.BlockPos",
      "net.minecraft.core.component.DataComponents",
      "net.minecraft.world.InteractionHand",
      "net.minecraft.world.InteractionResult",
      "net.minecraft.world.entity.player.Player",
      "net.minecraft.world.entity.projectile.FireworkRocketEntity",
      "net.minecraft.world.item.Item",
      "net.minecraft.world.item.ItemStack",
      "net.minecraft.world.item.Items",
      "net.minecraft.world.item.component.FireworkExplosion",
      "net.minecraft.world.item.component.Fireworks",
      "net.minecraft.world.level.Level",
    ],
    loaderImports: {
      fabric: ["net.minecraft.core.Registry", "net.minecraft.core.registries.BuiltInRegistries"],
      neoforge: [
        "net.minecraft.core.registries.Registries",
        "net.neoforged.bus.api.SubscribeEvent",
        "net.neoforged.fml.common.EventBusSubscriber",
        "net.neoforged.neoforge.registries.RegisterEvent",
      ],
    },
    init: {
      fabric: [
        "\tpublic static final Item ROCKET = Registry.register(",
        "\t\tBuiltInRegistries.ITEM,",
        "\t\t{{id}},",
        "\t\tnew FireworkLauncher(new Item.Properties().stacksTo(64)));",
      ],
      neoforge: [
        "\tpublic static final Item ROCKET = new FireworkLauncher(",
        "\t\tnew Item.Properties().stacksTo(64));",
      ],
    },
    wiring: {
      fabric: [],
      neoforge: [
        "\t@SubscribeEvent",
        "\tpublic static void onRegister(RegisterEvent event) {",
        "\t\tevent.register(Registries.ITEM, helper -> helper.register({{id}}, ROCKET));",
        "\t}",
      ],
    },
    header: same(" extends Item"),
    body: same([
      "\tpublic FireworkLauncher(Properties properties) {",
      "\t\tsuper(properties);",
      "\t}",
      "",
      "\t@Override",
      "\tpublic InteractionResult use(Level level, Player player, InteractionHand hand) {",
      "\t\tif (level.isClientSide()) {",
      "\t\t\t// Ракета создаётся только на сервере: на клиенте она была",
      "\t\t\t// бы вторая копия поверх присланной.",
      "\t\t\treturn InteractionResult.SUCCESS;",
      "\t\t}",
      "\t\tItemStack stack = player.getItemInHand(hand);",
      "",
      "\t\t// Форма взрыва, а не её числовой код: с 1.21 игра хранит Shape,",
      "\t\t// а цвета — в IntList. LARGE_BALL — самый заметный из",
      "\t\t// простых, 0xFF5A2D — оранжевый без ведущего #.",
      "\t\t// Два флага в конце: без мерцания и с дымом.",
      "\t\tFireworkExplosion explosion = new FireworkExplosion(",
      "\t\t\tFireworkExplosion.Shape.LARGE_BALL,",
      "\t\t\tIntList.of(0xFF5A2D),",
      "\t\t\tIntList.of(),",
      "\t\t\tfalse,",
      "\t\t\ttrue",
      "\t\t);",
      "\t\t// Ракета с уже готовым компонентом FIREWORKS: полёт 1 —",
      "\t\t// взрыв сразу, без подъёма в небо.",
      "\t\tItemStack rocketStack = new ItemStack(Items.FIREWORK_ROCKET);",
      "\t\trocketStack.set(DataComponents.FIREWORKS, new Fireworks(1, java.util.List.of(explosion)));",
      "",
      "\t\tlevel.addFreshEntity(new FireworkRocketEntity(level, rocketStack, player));",
      "\t\tstack.shrink(1);",
      "\t\treturn InteractionResult.CONSUME;",
      "\t}",
      "",
      "\t/** Блок, с которого запускается ракета — используется в описании предмета. */",
      "\tprotected BlockPos launchPos(Player player) {",
      "\t\treturn player.blockPosition();",
      "\t}",
    ]),
  },
  {
    id: "magic-food",
    title: "Еда с эффектом",
    group: "Предметы",
    description: "Съедобный предмет: восстанавливает силы и даёт эффект зелья.",
    className: "MagicFood",
    imports: [
      "net.minecraft.network.chat.Component",
      "net.minecraft.server.level.ServerPlayer",
      "net.minecraft.world.effect.MobEffectInstance",
      "net.minecraft.world.effect.MobEffects",
      "net.minecraft.world.entity.LivingEntity",
      "net.minecraft.world.food.FoodProperties",
      "net.minecraft.world.item.Item",
      "net.minecraft.world.item.ItemStack",
      "net.minecraft.world.level.Level",
    ],
    loaderImports: {
      fabric: ["net.minecraft.core.Registry", "net.minecraft.core.registries.BuiltInRegistries"],
      neoforge: [
        "net.minecraft.core.registries.Registries",
        "net.neoforged.bus.api.SubscribeEvent",
        "net.neoforged.fml.common.EventBusSubscriber",
        "net.neoforged.neoforge.registries.RegisterEvent",
      ],
    },
    init: {
      fabric: [
        "\tpublic static final Item BERRY = Registry.register(",
        "\t\tBuiltInRegistries.ITEM,",
        "\t\t{{id}},",
        "\t\tnew MagicFood(new Item.Properties().food(",
        "\t\t\tnew FoodProperties.Builder()",
        "\t\t\t\t.nutrition(4)",
        "\t\t\t\t.saturationModifier(0.3F)",
        "\t\t\t\t.build()",
        "\t\t)));",
      ],
      neoforge: [
        "\tpublic static final Item BERRY = new MagicFood(new Item.Properties().food(",
        "\t\tnew FoodProperties.Builder()",
        "\t\t\t.nutrition(4)",
        "\t\t\t.saturationModifier(0.3F)",
        "\t\t\t.build()",
        "\t));",
      ],
    },
    wiring: {
      fabric: [],
      neoforge: [
        "\t@SubscribeEvent",
        "\tpublic static void onRegister(RegisterEvent event) {",
        "\t\tevent.register(Registries.ITEM, helper -> helper.register({{id}}, BERRY));",
        "\t}",
      ],
    },
    header: same(" extends Item"),
    body: same([
      "\t/** Регенерация на 10 секунд после еды. */",
      "\tprivate static final int REGEN_TICKS = 200;",
      "",
      "\tpublic MagicFood(Properties properties) {",
      "\t\tsuper(properties);",
      "\t}",
      "",
      "\t/**",
      "\t * Вызывается, когда игрок доел предмет.",
      "\t *",
      "\t * Начиная с 1.21.5 метод возвращает стек, а не void: возвращать",
      "\t * нужно тот же, что пришёл, иначе предмет продолжит использоваться.",
      "\t *",
      "\t * Сообщение уходит только на сервере: на клиенте его показал бы",
      "\t * второй раз сам игровой чат.",
      "\t */",
      "\t@Override",
      "\tpublic ItemStack finishUsingItem(ItemStack stack, Level level, LivingEntity entity) {",
      "\t\tif (!level.isClientSide() && entity instanceof ServerPlayer player) {",
      "\t\t\tplayer.addEffect(new MobEffectInstance(MobEffects.REGENERATION, REGEN_TICKS, 0));",
      "\t\t\tplayer.sendSystemMessage(Component.translatable(\"messages.magic_food.eaten\"));",
      "\t\t}",
      "\t\treturn stack;",
      "\t}",
    ]),
  },
  {
    id: "server-tick",
    title: "Действие каждый серверный тик",
    group: "События",
    description: "Подписка на серверный тик: счётчик и вывод раз в полминуты.",
    className: "ServerTickHandler",
    imports: ["net.minecraft.network.chat.Component", "net.minecraft.server.MinecraftServer"],
    loaderImports: {
      fabric: ["net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents"],
      neoforge: [
        "net.neoforged.bus.api.SubscribeEvent",
        "net.neoforged.fml.common.EventBusSubscriber",
        "net.neoforged.neoforge.event.tick.ServerTickEvent",
      ],
    },
    init: same(["\tprivate static long ticks = 0;"]),
    wiring: {
      fabric: [
        "\tpublic ServerTickHandler() {",
        "\t\tServerTickEvents.END_SERVER_TICK.register(this::onServerTick);",
        "\t}",
        "",
        "\tprivate void onServerTick(MinecraftServer server) {",
      ],
      neoforge: [
        "\t@SubscribeEvent",
        "\tpublic static void onServerTick(ServerTickEvent.Post event) {",
        "\t\tMinecraftServer server = event.getServer();",
      ],
    },
    header: same(""),
    body: same([
      "\t\tticks++;",
      "\t\tif (ticks % (20 * 30) != 0) {",
      "\t\t\treturn;",
      "\t\t}",
      "\t\t// Сюда удобно снимать счётчики, чистить кэши или проверять",
      "\t\t// достижения раз в полминуты.",
      "\t\t// Список игроков берётся у PlayerList: у MinecraftServer своего",
      "\t\t// getAllPlayers() нет, а getPlayerList().getPlayers() — есть.",
      "\t\tserver.getPlayerList().getPlayers().forEach(player ->",
      "\t\t\tplayer.sendSystemMessage(Component.literal(\"Прошло 30 секунд с начала игры\"))",
      "\t\t);",
      "\t}",
    ]),
  },
  {
    id: "player-join",
    title: "Приветствие при входе",
    group: "События",
    description: "Сообщение в чат каждому, кто зашёл на сервер.",
    className: "PlayerJoinHandler",
    imports: ["net.minecraft.network.chat.Component"],
    loaderImports: {
      fabric: ["net.fabricmc.fabric.api.networking.v1.ServerPlayConnectionEvents"],
      neoforge: [
        "net.minecraft.server.level.ServerPlayer",
        "net.neoforged.bus.api.SubscribeEvent",
        "net.neoforged.fml.common.EventBusSubscriber",
        "net.neoforged.neoforge.event.entity.player.PlayerEvent",
      ],
    },
    init: same([""]),
    wiring: {
      fabric: [
        "\tpublic PlayerJoinHandler() {",
        "\t\t// JOIN срабатывает, когда игрок дошёл до спавна и мир у него",
        "\t\t// уже готов: раньше сообщение могло бы уйти в пустоту.",
        "\t\tServerPlayConnectionEvents.JOIN.register((handler, sender, server) -> {",
        "\t\t\thandler.player.sendSystemMessage(Component.literal(\"Добро пожаловать на сервер!\"));",
        "\t\t});",
        "\t}",
      ],
      neoforge: [
        "\t@SubscribeEvent",
        "\tpublic static void onPlayerJoin(PlayerEvent.PlayerLoggedInEvent event) {",
        "\t\t// getEntity() отдаёт Player, а сообщение в чат умеет",
        "\t\t// только ServerPlayer: у Player вместо этого",
        "\t\t// displayClientMessage, то есть надпись над инвентарём.",
        "\t\tif (event.getEntity() instanceof ServerPlayer player) {",
        "\t\t\tplayer.sendSystemMessage(Component.literal(\"Добро пожаловать на сервер!\"));",
        "\t\t}",
        "\t}",
      ],
    },
    header: same(""),
    body: same([]),
  },
  {
    id: "example-command",
    title: "Своя команда",
    group: "Команды",
    description: "Команда /<modid>info: игрок получает сведения о сервере.",
    className: "ExampleCommand",
    imports: [
      "net.minecraft.ChatFormatting",
      "net.minecraft.commands.Commands",
      "net.minecraft.network.chat.Component",
    ],
    loaderImports: {
      fabric: ["net.fabricmc.api.ModInitializer", "net.fabricmc.fabric.api.command.v2.CommandRegistrationCallback"],
      neoforge: [
        "net.neoforged.bus.api.SubscribeEvent",
        "net.neoforged.fml.common.EventBusSubscriber",
        "net.neoforged.neoforge.event.RegisterCommandsEvent",
      ],
    },
    init: same([""]),
    wiring: {
      fabric: [
        "\t@Override",
        "\tpublic void onInitialize() {",
        "\t\tCommandRegistrationCallback.EVENT.register((dispatcher, access, environment) ->",
        "\t\t\tdispatcher.register(Commands.literal(\"{{modId}}info\").executes(context -> {",
        "\t\t\t\tcontext.getSource().getPlayerOrException().sendSystemMessage(",
        "\t\t\t\t\tComponent.literal(\"Мир живёт \").append(",
        "\t\t\t\t\t\tComponent.literal(context.getSource().getLevel().getGameTime() + \" тиков\")",
        "\t\t\t\t\t\t\t.withStyle(ChatFormatting.AQUA)",
        "\t\t\t\t\t).append(Component.literal(\" — сервер в порядке\"))",
        "\t\t\t\t);",
        "\t\t\t\treturn 1;",
        "\t\t\t}))",
        "\t\t);",
        "\t}",
      ],
      neoforge: [
        "\t@SubscribeEvent",
        "\tpublic static void onRegisterCommands(RegisterCommandsEvent event) {",
        "\t\tevent.getDispatcher().register(",
        "\t\t\tCommands.literal(\"{{modId}}info\").executes(context -> {",
        "\t\t\t\tcontext.getSource().getPlayerOrException().sendSystemMessage(",
        "\t\t\t\t\tComponent.literal(\"Мир живёт \").append(",
        "\t\t\t\t\t\tComponent.literal(context.getSource().getLevel().getGameTime() + \" тиков\")",
        "\t\t\t\t\t\t\t.withStyle(ChatFormatting.AQUA)",
        "\t\t\t\t\t).append(Component.literal(\" — сервер в порядке\"))",
        "\t\t\t\t);",
        "\t\t\t\treturn 1;",
        "\t\t\t})",
        "\t\t);",
        "\t}",
      ],
    },
    header: {
      fabric: " implements ModInitializer",
      neoforge: "",
    },
    body: same([]),
  },
  {
    id: "command-with-arguments",
    title: "Команда с аргументом и подсказками",
    group: "Команды",
    description:
      "Команда /<modid>give <предмет>: принимает аргумент и подсказывает варианты по Tab.",
    className: "ArgumentCommand",
    imports: [
      // StringArgumentType живёт в brigadier, а не в пакете Minecraft:
      // net.minecraft.commands.arguments — только типы, добавленные самой
      // игрой. Ошибка в этом импорте неочевидна: javac пишет «не найден
      // символ», хотя Arguments был на месте.
      "com.mojang.brigadier.arguments.StringArgumentType",
      "net.minecraft.ChatFormatting",
      "net.minecraft.commands.Commands",
      "net.minecraft.commands.SharedSuggestionProvider",
      "net.minecraft.network.chat.Component",
    ],
    loaderImports: {
      fabric: [
        "net.fabricmc.api.ModInitializer",
        "net.fabricmc.fabric.api.command.v2.CommandRegistrationCallback",
      ],
      neoforge: [
        "net.neoforged.bus.api.SubscribeEvent",
        "net.neoforged.fml.common.EventBusSubscriber",
        "net.neoforged.neoforge.event.RegisterCommandsEvent",
      ],
    },
    init: same([""]),
    wiring: {
      fabric: [
        "\t@Override",
        "\tpublic void onInitialize() {",
        "\t\tCommandRegistrationCallback.EVENT.register((dispatcher, access, environment) ->",
        "\t\t\tdispatcher.register(",
        "\t\t\t\tCommands.literal(\"{{modId}}give\")",
        "\t\t\t\t\t.then(",
        "\t\t\t\t\t\tCommands.argument(\"item\", StringArgumentType.word())",
        "\t\t\t\t\t\t\t// Подсказки по Tab: игрок видит их, не набирая",
        "\t\t\t\t\t\t\t// команду целиком.",
        "\t\t\t\t\t\t\t.suggests((context, builder) ->",
        "\t\t\t\t\t\t\t\tSharedSuggestionProvider.suggest(",
        "\t\t\t\t\t\t\t\t\tjava.util.List.of(\"diamond\", \"emerald\", \"iron_ingot\"),",
        "\t\t\t\t\t\t\t\t\tbuilder",
        "\t\t\t\t\t\t\t\t)",
        "\t\t\t\t\t\t\t)",
        "\t\t\t\t\t\t\t.executes(context -> {",
        "\t\t\t\t\t\t\t\tString item = StringArgumentType.getString(context, \"item\");",
        "\t\t\t\t\t\t\t\tcontext.getSource().sendSystemMessage(",
        "\t\t\t\t\t\t\t\t\tComponent.literal(\"Выдаю: \").append(",
        "\t\t\t\t\t\t\t\t\t\tComponent.literal(item).withStyle(ChatFormatting.AQUA)",
        "\t\t\t\t\t\t\t\t\t)",
        "\t\t\t\t\t\t\t\t);",
        "\t\t\t\t\t\t\t\treturn 1;",
        "\t\t\t\t\t\t\t})",
        "\t\t\t\t\t)",
        "\t\t\t)",
        "\t\t);",
        "\t}",
      ],
      neoforge: [
        "\t@SubscribeEvent",
        "\tpublic static void onRegisterCommands(RegisterCommandsEvent event) {",
        "\t\tevent.getDispatcher().register(",
        "\t\t\tCommands.literal(\"{{modId}}give\")",
        "\t\t\t\t.then(",
        "\t\t\t\t\tCommands.argument(\"item\", StringArgumentType.word())",
        "\t\t\t\t\t\t.suggests((context, builder) ->",
        "\t\t\t\t\t\t\tSharedSuggestionProvider.suggest(",
        "\t\t\t\t\t\t\t\tjava.util.List.of(\"diamond\", \"emerald\", \"iron_ingot\"),",
        "\t\t\t\t\t\t\t\tbuilder",
        "\t\t\t\t\t\t\t)",
        "\t\t\t\t\t\t)",
        "\t\t\t\t\t\t.executes(context -> {",
        "\t\t\t\t\t\t\tString item = StringArgumentType.getString(context, \"item\");",
        "\t\t\t\t\t\t\tcontext.getSource().sendSystemMessage(",
        "\t\t\t\t\t\t\t\tComponent.literal(\"Выдаю: \").append(",
        "\t\t\t\t\t\t\t\t\tComponent.literal(item).withStyle(ChatFormatting.AQUA)",
        "\t\t\t\t\t\t\t\t)",
        "\t\t\t\t\t\t\t);",
        "\t\t\t\t\t\t\treturn 1;",
        "\t\t\t\t\t\t})",
        "\t\t\t\t)",
        "\t\t);",
        "\t}",
      ],
    },
    header: {
      fabric: " implements ModInitializer",
      neoforge: "",
    },
    body: same([]),
  },
  {
    id: "healing-kit",
    title: "Аптечка",
    group: "Предметы",
    description: "Предмет, который лечит 3 сердца и даёт регенерацию, если есть чем лечиться.",
    className: "HealingKit",
    imports: [
      "net.minecraft.network.chat.Component",
      "net.minecraft.server.level.ServerPlayer",
      "net.minecraft.world.InteractionHand",
      "net.minecraft.world.InteractionResult",
      "net.minecraft.world.effect.MobEffectInstance",
      "net.minecraft.world.effect.MobEffects",
      "net.minecraft.world.entity.player.Player",
      "net.minecraft.world.item.Item",
      "net.minecraft.world.item.ItemStack",
      "net.minecraft.world.level.Level",
    ],
    loaderImports: {
      fabric: ["net.minecraft.core.Registry", "net.minecraft.core.registries.BuiltInRegistries"],
      neoforge: [
        "net.minecraft.core.registries.Registries",
        "net.neoforged.bus.api.SubscribeEvent",
        "net.neoforged.fml.common.EventBusSubscriber",
        "net.neoforged.neoforge.registries.RegisterEvent",
      ],
    },
    init: {
      fabric: [
        "\tpublic static final Item KIT = Registry.register(",
        "\t\tBuiltInRegistries.ITEM,",
        "\t\t{{id}},",
        "\t\tnew HealingKit(new Item.Properties().stacksTo(16)));",
      ],
      neoforge: [
        "\tpublic static final Item KIT = new HealingKit(new Item.Properties().stacksTo(16));",
      ],
    },
    wiring: {
      fabric: [],
      neoforge: [
        "\t@SubscribeEvent",
        "\tpublic static void onRegister(RegisterEvent event) {",
        "\t\tevent.register(Registries.ITEM, helper -> helper.register({{id}}, KIT));",
        "\t}",
      ],
    },
    header: same(" extends Item"),
    body: same([
      "\tpublic HealingKit(Properties properties) {",
      "\t\tsuper(properties);",
      "\t}",
      "",
      "\t@Override",
      "\tpublic InteractionResult use(Level level, Player player, InteractionHand hand) {",
      "\t\t// На клиенте лечение не применяем: здоровье всё равно",
      "\t\t// придёт от сервера, а предмет иначе списался бы дважды.",
      "\t\tif (level.isClientSide()) {",
      "\t\t\treturn InteractionResult.SUCCESS;",
      "\t\t}",
      "\t\tif (player.getHealth() >= player.getMaxHealth()) {",
      "\t\t\t// Сообщение в чат умеет только ServerPlayer: у Player",
      "\t\t\t// такого метода нет, зато есть displayClientMessage.",
      "\t\t\t// Ветка серверная, поэтому проверка всегда проходит.",
      "\t\t\tif (player instanceof ServerPlayer serverPlayer) {",
      "\t\t\t\tserverPlayer.sendSystemMessage(",
      "\t\t\t\t\tComponent.translatable(\"messages.healing_kit.full\")",
      "\t\t\t\t);",
      "\t\t\t}",
      "\t\t\treturn InteractionResult.FAIL;",
      "\t\t}",
      "\t\t// 6 единиц — это 3 сердца: в игре здоровье считается",
      "\t\t// в два раза больше, чем показывают сердечки.",
      "\t\tplayer.heal(6.0F);",
      "\t\tplayer.addEffect(new MobEffectInstance(MobEffects.REGENERATION, 100, 0));",
      "\t\tplayer.getItemInHand(hand).shrink(1);",
      "\t\treturn InteractionResult.CONSUME;",
      "\t}",
    ]),
  },
  {
    id: "glowing-block",
    title: "Светящийся блок",
    group: "Блоки",
    description: "Блок, который всегда светит: свет задаётся при регистрации, без состояний.",
    className: "GlowingBlock",
    imports: [
      "net.minecraft.world.item.Item",
      "net.minecraft.world.level.block.Block",
      "net.minecraft.world.level.block.state.BlockBehaviour",
    ],
    loaderImports: {
      fabric: [
        "net.minecraft.core.Registry",
        "net.minecraft.core.registries.BuiltInRegistries",
        "net.minecraft.world.item.BlockItem",
      ],
      neoforge: [
        "net.minecraft.core.registries.Registries",
        "net.minecraft.world.item.BlockItem",
        "net.neoforged.bus.api.SubscribeEvent",
        "net.neoforged.fml.common.EventBusSubscriber",
        "net.neoforged.neoforge.registries.RegisterEvent",
      ],
    },
    init: {
      fabric: [
        "\tpublic static final Block BLOCK = Registry.register(",
        "\t\tBuiltInRegistries.BLOCK,",
        "\t\t{{id}},",
        "\t\tnew GlowingBlock(",
        "\t\t\t// lightLevel принимает функцию от состояния, но состояний",
        "\t\t\t// у блока нет — значение просто одно.",
        "\t\t\tBlockBehaviour.Properties.of()",
        "\t\t\t\t.lightLevel(state -> 15)",
        "\t\t\t\t.strength(0.3F)",
        "\t\t\t\t// Прозрачный блок по умолчанию считается полным кубом",
        "\t\t\t\t// и перекрывает свет: без noOcclusion он не светит.",
        "\t\t\t\t.noOcclusion()",
        "\t\t));",
        "",
        "\tpublic static final Item BLOCK_ITEM = Registry.register(",
        "\t\tBuiltInRegistries.ITEM,",
        "\t\t{{id}},",
        "\t\tnew BlockItem(BLOCK, new Item.Properties()));",
      ],
      neoforge: [
        "\tpublic static final Block BLOCK = new GlowingBlock(",
        "\t\tBlockBehaviour.Properties.of()",
        "\t\t\t.lightLevel(state -> 15)",
        "\t\t\t.strength(0.3F)",
        "\t\t\t.noOcclusion()",
        "\t\t);",
        "",
        "\tpublic static final Item BLOCK_ITEM = new BlockItem(BLOCK, new Item.Properties());",
      ],
    },
    wiring: {
      fabric: [],
      neoforge: [
        "\t@SubscribeEvent",
        "\tpublic static void onRegister(RegisterEvent event) {",
        "\t\tevent.register(Registries.BLOCK, helper -> helper.register({{id}}, BLOCK));",
        "\t\tevent.register(Registries.ITEM, helper -> helper.register({{id}}, BLOCK_ITEM));",
        "\t}",
      ],
    },
    header: same(" extends Block"),
    body: same([
      "\tpublic GlowingBlock(Properties properties) {",
      "\t\tsuper(properties);",
      "\t}",
    ]),
  },
  {
    id: "slow-block",
    title: "Блок-грязь",
    group: "Блоки",
    description: "Блок, который замедляет всё живое, кто в него зашёл: лошади и волки тоже.",
    className: "MudBlock",
    imports: [
      "net.minecraft.core.BlockPos",
      "net.minecraft.world.effect.MobEffectInstance",
      "net.minecraft.world.effect.MobEffects",
      "net.minecraft.world.entity.Entity",
      "net.minecraft.world.entity.InsideBlockEffectApplier",
      "net.minecraft.world.entity.LivingEntity",
      "net.minecraft.world.level.Level",
      "net.minecraft.world.level.block.Block",
      "net.minecraft.world.level.block.state.BlockBehaviour",
      "net.minecraft.world.level.block.state.BlockState",
    ],
    loaderImports: {
      fabric: [
        "net.minecraft.core.Registry",
        "net.minecraft.core.registries.BuiltInRegistries",
        "net.minecraft.world.item.BlockItem",
        "net.minecraft.world.item.Item",
      ],
      neoforge: [
        "net.minecraft.core.registries.Registries",
        "net.minecraft.world.item.BlockItem",
        "net.minecraft.world.item.Item",
        "net.neoforged.bus.api.SubscribeEvent",
        "net.neoforged.fml.common.EventBusSubscriber",
        "net.neoforged.neoforge.registries.RegisterEvent",
      ],
    },
    init: {
      fabric: [
        "\tpublic static final Block BLOCK = Registry.register(",
        "\t\tBuiltInRegistries.BLOCK,",
        "\t\t{{id}},",
        "\t\tnew MudBlock(BlockBehaviour.Properties.of().strength(0.5F).sound(",
        "\t\t\tnet.minecraft.world.level.block.SoundType.MUD)));",
        "",
        "\tpublic static final Item BLOCK_ITEM = Registry.register(",
        "\t\tBuiltInRegistries.ITEM,",
        "\t\t{{id}},",
        "\t\tnew BlockItem(BLOCK, new Item.Properties()));",
      ],
      neoforge: [
        "\tpublic static final Block BLOCK = new MudBlock(",
        "\t\tBlockBehaviour.Properties.of().strength(0.5F).sound(",
        "\t\t\tnet.minecraft.world.level.block.SoundType.MUD));",
        "",
        "\tpublic static final Item BLOCK_ITEM = new BlockItem(BLOCK, new Item.Properties());",
      ],
    },
    wiring: {
      fabric: [],
      neoforge: [
        "\t@SubscribeEvent",
        "\tpublic static void onRegister(RegisterEvent event) {",
        "\t\tevent.register(Registries.BLOCK, helper -> helper.register({{id}}, BLOCK));",
        "\t\tevent.register(Registries.ITEM, helper -> helper.register({{id}}, BLOCK_ITEM));",
        "\t}",
      ],
    },
    header: same(" extends Block"),
    body: same([
      "\tpublic MudBlock(Properties properties) {",
      "\t\tsuper(properties);",
      "\t}",
      "",
      "\t@Override",
      "\tprotected void entityInside(",
      "\t\tBlockState state,",
      "\t\tLevel level,",
      "\t\tBlockPos pos,",
      "\t\tEntity entity,",
      "\t\tInsideBlockEffectApplier applier,",
      "\t\tboolean insideEntity",
      "\t) {",
      "\t\tsuper.entityInside(state, level, pos, entity, applier, insideEntity);",
      "\t\t// LivingEntity, а не Player: иначе блок работал бы «через раз»",
      "\t\t// и мобов нельзя было бы на нём подловить.",
      "\t\tif (entity instanceof LivingEntity living) {",
      "\t\t\t// SLOWNESS, а не MOVEMENT_SLOWDOWN: второе имя было у",
      "\t\t\t// эффекта до 1.21.4.",
      "\t\t\tliving.addEffect(new MobEffectInstance(MobEffects.SLOWNESS, 40, 0));",
      "\t\t}",
      "\t}",
    ]),
  },
  {
    id: "client-tick",
    title: "Действие каждый клиентский тик",
    group: "События",
    description: "Подписка на клиентский тик: счётчик кадров и вывод раз в полминуты.",
    className: "ClientTickHandler",
    imports: ["net.minecraft.client.Minecraft"],
    loaderImports: {
      fabric: ["net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents"],
      neoforge: [
        "net.neoforged.bus.api.SubscribeEvent",
        "net.neoforged.fml.common.EventBusSubscriber",
        "net.neoforged.neoforge.client.event.ClientTickEvent",
      ],
    },
    init: same(["\tprivate static int frames = 0;"]),
    // Клиентский тик существует только на стороне игрока: Minecraft и
    // ClientTickEvents лежат в клиентском source set.
    sourceSet: "client",
    wiring: {
      fabric: [
        "\tpublic ClientTickHandler() {",
        "\t\t// END_CLIENT_TICK срабатывает в конце кадра на клиенте.",
        "\t\t// Здесь можно трогать только то, что принадлежит этому",
        "\t\t// игроку: мир на сервере про него ещё не знает.",
        "\t\tClientTickEvents.END_CLIENT_TICK.register(this::onClientTick);",
        "\t}",
        "",
        "\tprivate void onClientTick(Minecraft client) {",
      ],
      neoforge: [
        "\t@SubscribeEvent",
        "\tpublic static void onClientTick(ClientTickEvent.Post event) {",
      ],
    },
    header: same(""),
    body: same([
      "\t\tframes++;",
      "\t\tif (frames % (20 * 30) != 0) {",
      "\t\t\treturn;",
      "\t\t}",
      "\t\t// Сюда удобно считать FPS, обновлять свою полоску прогресса",
      "\t\t// или пересчитывать что-то в интерфейсе — раз в полминуты.",
      "\t\tSystem.out.println(\"Прошло 30 секунд с последней отметки\");",
      "\t}",
    ]),
  },
  {
    id: "player-death",
    title: "Событие смерти игрока",
    group: "События",
    description: "Сообщение в чат при смерти — без отмены смерти и без правки добычи.",
    className: "PlayerDeathHandler",
    imports: [
      "net.minecraft.network.chat.Component",
      "net.minecraft.server.level.ServerPlayer",
    ],
    loaderImports: {
      fabric: ["net.fabricmc.fabric.api.entity.event.v1.ServerLivingEntityEvents"],
      neoforge: [
        // ServerPlayer и здесь: событие смерти приходит общим,
        // а сообщение в чат умеет только серверный игрок.
        "net.neoforged.bus.api.SubscribeEvent",
        "net.neoforged.fml.common.EventBusSubscriber",
        "net.neoforged.neoforge.event.entity.living.LivingDeathEvent",
      ],
    },
    init: same([""]),
    wiring: {
      fabric: [
        "\tpublic PlayerDeathHandler() {",
        "\t\t// AFTER_DEATH, а не BEFORE_DEATH: в BEFORE_DEATH смерть ещё",
        "\t\t// можно отменить, и сообщение оказалось бы ложью.",
        "\t\tServerLivingEntityEvents.AFTER_DEATH.register((entity, source) -> {",
        "\t\t\tif (entity instanceof ServerPlayer player) {",
        "\t\t\t\tplayer.sendSystemMessage(",
        "\t\t\t\t\tComponent.literal(\"Вы погибли! Опыт при этом не теряется.\")",
        "\t\t\t\t);",
        "\t\t\t}",
        "\t\t});",
        "\t}",
      ],
      neoforge: [
        "\t@SubscribeEvent",
        "\tpublic static void onDeath(LivingDeathEvent event) {",
        "\t\tif (event.getEntity() instanceof ServerPlayer player) {",
        "\t\t\tplayer.sendSystemMessage(",
        "\t\t\t\tComponent.literal(\"Вы погибли! Опыт при этом не теряется.\")",
        "\t\t\t);",
        "\t\t}",
        "\t}",
      ],
    },
    header: same(""),
    body: same([]),
  },
];

/** Заготовки серверных плагинов — код один для всех четырёх ядер. */
const PLUGIN_SPECS: PluginSnippetSpec[] = [
  {
    id: "plugin-command",
    title: "Своя команда с подсказками",
    group: "Команды",
    description:
      "Обработчик команды с подсказками по Tab. Подключается в onEnable главного класса.",
    className: "DemoCommand",
    imports: [
      "java.util.ArrayList",
      "java.util.List",
      "org.bukkit.Bukkit",
      "org.bukkit.command.Command",
      "org.bukkit.command.CommandExecutor",
      "org.bukkit.command.CommandSender",
      "org.bukkit.command.TabCompleter",
      "org.bukkit.util.StringUtil",
    ],
    pluginImports: [],
    init: [
      "\t/**",
      "\t * Подключение в onEnable() главного класса:",
      "\t *",
      "\t * <pre>",
      "\t * getCommand(\"{{modId}}\").setExecutor(new DemoCommand());",
      "\t * getCommand(\"{{modId}}\").setTabCompleter(new DemoCommand());",
      "\t * </pre>",
      "\t *",
      "\t * Сама команда при этом должна быть описана в plugin.yml —",
      "\t * иначе getCommand вернёт null, и сервер упадёт при старте.",
      "\t */",
    ],
    wiring: [],
    header: " implements CommandExecutor, TabCompleter",
    body: [
      "\t@Override",
      "\tpublic boolean onCommand(",
      "\t\tCommandSender sender, Command command, String label, String[] args",
      "\t) {",
      "\t\tif (args.length == 0) {",
      "\t\t\tsender.sendMessage(\"Использование: /{{modId}} say <текст>\");",
      "\t\t\treturn true;",
      "\t\t}",
      "\t\t// args уже разбит по пробелам, поэтому склейка обратно",
      "\t\t// сохраняет текст сообщения как его набрали.",
      "\t\tString message = String.join(\" \", args);",
      "\t\tBukkit.broadcastMessage(\"[\" + label + \"] \" + message);",
      "\t\treturn true;",
      "\t}",
      "",
      "\t@Override",
      "\tpublic List<String> onTabComplete(",
      "\t\tCommandSender sender, Command command, String label, String[] args",
      "\t) {",
      "\t\t// null — «подсказывать нечего»: сервер покажет своё.",
      "\t\tif (args.length != 1) {",
      "\t\t\treturn null;",
      "\t\t}",
      "\t\t// copyPartialMatches оставляет только то, что уже совпадает",
      "\t\t// с тем, что игрок набрал.",
      "\t\treturn StringUtil.copyPartialMatches(",
      "\t\t\targs[0], List.of(\"say\", \"help\", \"time\"), new ArrayList<>()",
      "\t\t);",
      "\t}",
    ],
  },
  {
    id: "join-leave-listener",
    title: "Приветствие и прощание",
    group: "События",
    description: "Слушатель входа и выхода: сообщение в чат при заходе игрока на сервер.",
    className: "JoinLeaveListener",
    imports: [
      "org.bukkit.Bukkit",
      "org.bukkit.entity.Player",
      "org.bukkit.event.EventHandler",
      "org.bukkit.event.Listener",
      "org.bukkit.event.player.PlayerJoinEvent",
      "org.bukkit.event.player.PlayerQuitEvent",
    ],
    pluginImports: [],
    init: [],
    wiring: [],
    header: " implements Listener",
    body: [
      "\t@EventHandler",
      "\tpublic void onJoin(PlayerJoinEvent event) {",
      "\t\tPlayer player = event.getPlayer();",
      "\t\tplayer.sendMessage(\"Добро пожаловать, \" + player.getName() + \"!\");",
      "",
      "\t\t// Вошедший уже есть в getOnlinePlayers(), поэтому его",
      "\t\t// пропускаем — иначе он увидел бы сообщение дважды.",
      "\t\tfor (Player online : Bukkit.getOnlinePlayers()) {",
      "\t\t\tif (!online.equals(player)) {",
      "\t\t\t\tonline.sendMessage(\"На сервер зашёл \" + player.getName());",
      "\t\t\t}",
      "\t\t}",
      "\t}",
      "",
      "\t@EventHandler",
      "\tpublic void onQuit(PlayerQuitEvent event) {",
      "\t\tBukkit.broadcastMessage(event.getPlayer().getName() + \" вышел с сервера\");",
      "\t}",
    ],
  },
  {
    id: "block-break-listener",
    title: "Правила разрушения блоков",
    group: "События",
    description:
      "Слушатель разрушения блоков: запрет отдельных блоков и проверка права на лобление.",
    className: "BlockBreakListener",
    imports: [
      "java.util.Set",
      "org.bukkit.GameMode",
      "org.bukkit.Material",
      "org.bukkit.entity.Player",
      "org.bukkit.event.EventHandler",
      "org.bukkit.event.Listener",
      "org.bukkit.event.block.BlockBreakEvent",
    ],
    pluginImports: [],
    init: [
      "\t/**",
      "\t * Блоки, которые нельзя сломать никем и никогда.",
      "\t *",
      "\t * Набор практичнее держать в config.yml, но и константой",
      "\t * он читается.",
      "\t */",
      "\tprivate static final Set<Material> PROTECTED_BLOCKS =",
      "\t\tSet.of(Material.BEDROCK, Material.END_PORTAL_FRAME);",
    ],
    wiring: [],
    header: " implements Listener",
    body: [
      "\t@EventHandler",
      "\tpublic void onBreak(BlockBreakEvent event) {",
      "\t\tif (PROTECTED_BLOCKS.contains(event.getBlock().getType())) {",
      "\t\t\tevent.setCancelled(true);",
      "\t\t\tevent.getPlayer().sendMessage(\"Этот блок ломать нельзя.\");",
      "\t\t\treturn;",
      "\t\t}",
      "",
      "\t\t// В creative блоки ломаются мгновенно. Ограничение нужно",
      "\t\t// только выживающим — иначе администратор не смог бы",
      "\t\t// починить испорченную карту.",
      "\t\tPlayer player = event.getPlayer();",
      "\t\tif (player.getGameMode() == GameMode.CREATIVE) {",
      "\t\t\treturn;",
      "\t\t}",
      "\t\tif (!player.hasPermission(\"{{modId}}.mine\")) {",
      "\t\t\tevent.setCancelled(true);",
      "\t\t\tplayer.sendMessage(\"Нужно право {{modId}}.mine.\");",
      "\t\t}",
      "\t}",
    ],
  },
  {
    id: "inventory-guard",
    title: "Запрет перемещения предмета",
    group: "События",
    description: "Слушатель инвентаря: не даёт класть и перетаскивать выбранный предмет.",
    className: "InventoryGuardListener",
    imports: [
      "java.util.Set",
      "org.bukkit.Material",
      "org.bukkit.event.EventHandler",
      "org.bukkit.event.Listener",
      "org.bukkit.event.inventory.InventoryClickEvent",
      "org.bukkit.event.inventory.InventoryDragEvent",
      "org.bukkit.inventory.ItemStack",
    ],
    pluginImports: [],
    init: [
      "\t/** Предметы, которые нельзя перекладывать в инвентаре. */",
      "\tprivate static final Set<Material> LOCKED = Set.of(Material.COMPASS);",
    ],
    wiring: [],
    header: " implements Listener",
    body: [
      "\t@EventHandler",
      "\tpublic void onClick(InventoryClickEvent event) {",
      "\t\t// Смотрим предмет «на курсоре», а не слот нажатия: при",
      "\t\t// shift-клике предмет попадает совсем в другой слот.",
      "\t\tItemStack cursor = event.getCursor();",
      "\t\tif (cursor == null || !LOCKED.contains(cursor.getType())) {",
      "\t\t\treturn;",
      "\t\t}",
      "\t\tevent.setCancelled(true);",
      "\t\tevent.getWhoClicked().sendMessage(\"Этот предмет нельзя перемещать.\");",
      "\t}",
      "",
      "\t@EventHandler",
      "\tpublic void onDrag(InventoryDragEvent event) {",
      "\t\t// При перетаскивании смотрим на предмет под курсором.",
      "\t\t// Список сырых слотов включает ячейки чужих инвентарей,",
      "\t\t// и обращение к ним вернуло бы null.",
      "\t\tItemStack dragged = event.getOldCursor();",
      "\t\tif (dragged == null || !LOCKED.contains(dragged.getType())) {",
      "\t\t\treturn;",
      "\t\t}",
      "\t\tevent.setCancelled(true);",
      "\t\tevent.getWhoClicked().sendMessage(\"Этот предмет нельзя перемещать.\");",
      "\t}",
    ],
  },
  {
    id: "repeat-task",
    title: "Повторяющаяся задача",
    group: "События",
    description:
      "Задача по таймеру: счётчик игровых суток и рассылка раз в игровой день. На Folia нужен getGlobalRegionScheduler.",
    className: "RepeatingTask",
    imports: [
      "org.bukkit.Bukkit",
      "org.bukkit.plugin.Plugin",
      "org.bukkit.scheduler.BukkitTask",
    ],
    pluginImports: [],
    init: ["\tprivate BukkitTask task;", "\tprivate long ticks = 0;"],
    wiring: [],
    header: "",
    body: [
      "\t/** Запуск из onEnable(). */",
      "\tpublic void start(Plugin plugin) {",
      "\t\tstop();",
      "\t\t// 20 тиков — раз в секунду. Начальная задержка равна",
      "\t\t// периоду: иначе задача сработает ещё и сразу при старте.",
      "\t\ttask = Bukkit.getScheduler().runTaskTimer(plugin, this::onTick, 20L, 20L);",
      "\t}",
      "",
      "\t/**",
      "\t * Остановка из onDisable(). Плагин можно выключить, не",
      "\t * останавливая сервер, и задача без этого упала бы.",
      "\t */",
      "\tpublic void stop() {",
      "\t\tif (task == null) {",
      "\t\t\treturn;",
      "\t\t}",
      "\t\ttask.cancel();",
      "\t\ttask = null;",
      "\t}",
      "",
      "\tprivate void onTick() {",
      "\t\tticks++;",
      "\t\t// 24000 тиков — полный игровой день.",
      "\t\tif (ticks % 24000L != 0L) {",
      "\t\t\treturn;",
      "\t\t}",
      "\t\tBukkit.broadcastMessage(",
      "\t\t\t\"Прошёл игровой день. Онлайн: \" + Bukkit.getOnlinePlayers().size()",
      "\t\t);",
      "\t}",
    ],
  },
  {
    id: "custom-item",
    title: "Свой предмет и рецепт",
    group: "Предметы",
    description:
      "Предмет с именем и описанием плюс рецепт крафта: оба регистрируются из onEnable.",
    className: "WandRecipes",
    imports: [
      "java.util.List",
      "org.bukkit.Bukkit",
      "org.bukkit.Material",
      "org.bukkit.inventory.ItemStack",
      "org.bukkit.inventory.ShapedRecipe",
      "org.bukkit.inventory.meta.ItemMeta",
    ],
    pluginImports: [],
    init: [],
    wiring: [],
    header: "",
    body: [
      "\t/**",
      "\t * Палка с именем и описанием — то, что игрок видит в подсказке.",
      "\t */",
      "\tprivate ItemStack wand() {",
      "\t\tItemStack wand = new ItemStack(Material.STICK);",
      "\t\t// getItemMeta возвращает null у предметов без метаданных,",
      "\t\t// поэтому проверка обязательна.",
      "\t\tItemMeta meta = wand.getItemMeta();",
      "\t\tif (meta != null) {",
      "\t\t\tmeta.setDisplayName(\"Палка вечности\");",
      "\t\t\tmeta.setLore(List.of(\"Не тонет в воде.\"));",
      "\t\t\twand.setItemMeta(meta);",
      "\t\t}",
      "\t\treturn wand;",
      "\t}",
      "",
      "\t/** Вызов из onEnable(): рецепт регистрируют один раз. */",
      "\tpublic void register() {",
      "\t\tShapedRecipe recipe = new ShapedRecipe(wand());",
      "\t\t// Схема 3×3: X — нужный ингредиент, пробел — пустая клетка.",
      "\t\trecipe.shape(\" X \", \" X \", \" X \");",
      "\t\trecipe.setIngredient('X', Material.STICK);",
      "\t\tBukkit.addRecipe(recipe);",
      "\t}",
    ],
  },
  {
    id: "plugin-config",
    title: "Настройки из config.yml",
    group: "Служебное",
    description: "Чтение настроек плагина с разумными значениями по умолчанию.",
    className: "PluginSettings",
    imports: [
      "org.bukkit.configuration.file.FileConfiguration",
      "org.bukkit.plugin.java.JavaPlugin",
    ],
    pluginImports: [],
    init: ["\tprivate final JavaPlugin plugin;"],
    wiring: [],
    header: "",
    body: [
      "\tpublic PluginSettings(JavaPlugin plugin) {",
      "\t\tthis.plugin = plugin;",
      "\t\t// saveDefaultConfig копирует config.yml из resources в папку",
      "\t\t// плагина. Без неё getConfig() вернёт пустую конфигурацию,",
      "\t\t// и всё ушло бы в значения по умолчанию.",
      "\t\tplugin.saveDefaultConfig();",
      "\t}",
      "",
      "\t/** Строка приветствия; «%name%» сервер подставит сам. */",
      "\tpublic String greeting() {",
      "\t\tFileConfiguration config = plugin.getConfig();",
      "\t\treturn config.getString(\"greeting\", \"Привет, %name%!\");",
      "\t}",
      "",
      "\t/** Задержка в тиках, но не отрицательная — иначе планировщик упадёт. */",
      "\tpublic int cooldownTicks() {",
      "\t\treturn Math.max(0, plugin.getConfig().getInt(\"cooldown-ticks\", 100));",
      "\t}",
      "",
      "\t/** После правки config.yml на диске — без этого он не подхватит. */",
      "\tpublic void reload() {",
      "\t\tplugin.reloadConfig();",
      "\t}",
    ],
  },
  {
    id: "broadcast-helper",
    title: "Рассылка и права",
    group: "Служебное",
    description: "Пишет сообщение всем онлайн либо только отправителю — в зависимости от права.",
    className: "BroadcastHelper",
    imports: [
      "org.bukkit.Bukkit",
      "org.bukkit.command.CommandSender",
      "org.bukkit.entity.Player",
    ],
    pluginImports: [],
    init: [],
    wiring: [],
    header: "",
    body: [
      "\t/** Пишет в чат всем, кто онлайн. */",
      "\tpublic static void broadcast(String message) {",
      "\t\tfor (Player player : Bukkit.getOnlinePlayers()) {",
      "\t\t\tplayer.sendMessage(message);",
      "\t\t}",
      "\t}",
      "",
      "\t/**",
      "\t * Отвечает отправителю, а если у него нет права — всем.",
      "\t *",
      "\t * Право проверяется до показа сообщения: иначе любой игрок",
      "\t * увидел бы объявление администратора.",
      "\t */",
      "\tpublic static void replyOrBroadcast(",
      "\t\tCommandSender sender, String message, String permission",
      "\t) {",
      "\t\tif (sender.hasPermission(permission)) {",
      "\t\t\tsender.sendMessage(message);",
      "\t\t\treturn;",
      "\t\t}",
      "\t\tbroadcast(message);",
      "\t}",
    ],
  },
];

/** Загрузчики, для которых у заготовки есть различие в коде. */
export type SnippetLoader = Extract<LoaderId, "fabric" | "neoforge">;

/** Части класса, уже разрешённые под конкретный загрузчик или ядро. */
type ResolvedParts = {
  id: string;
  title: string;
  description: string;
  className: string;
  header: string;
  imports: string[];
  init: string[];
  wiring: string[];
  body: string[];
};

/**
 * Импорт класса идентификатора ресурса, если он правда нужен.
 *
 * `{{id}}` раскрывается в `Identifier.fromNamespaceAndPath(...)` (а на
 * старых версиях — в `new ResourceLocation(...)`), и без импорта этот
 * файл не компилируется. Имя класса менялось вместе с переездом пакета
 * (в 1.21.9+ это net.minecraft.resources.Identifier), поэтому берётся
 * из identifierRefFor, а не пишется строкой.
 *
 * Импорт добавляется только тем заготовкам, которые что-то
 * регистрируют: лишний import в файле без id был бы враньём, за
 * которым ничего не стоит.
 */
function identifierImportsIfNeeded(parts: ResolvedParts, gameVersion: string): string[] {
  const lines = [...parts.init, ...parts.wiring, ...parts.body];
  if (!lines.some((line) => line.includes("{{id}}"))) {
    return [];
  }
  const id = identifierRefFor(gameVersion);
  return [`${id.packageName}.${id.className}`];
}

/**
 * Импорт пакета, который переезжал между версиями.
 *
 * `FoodProperties` с 1.21.2 живёт в `world.food`, а раньше был в
 * `world.item`. Заготовка пишется по новому адресу, и для старых
 * версий адрес подменяется: иначе javac сказал бы «не найден символ»
 * на месте, где импорт указывал в несуществующий пакет.
 */
function relocatedImports(imports: string[], gameVersion: string): string[] {
  const oldFood = !versionAtLeast(gameVersion, 1, 21, 2);
  if (!oldFood) return imports;
  return imports.map((name) =>
    name === "net.minecraft.world.food.FoodProperties"
      ? "net.minecraft.world.item.FoodProperties"
      : name,
  );
}

/**
 * Подставляет подстановки и собирает класс целиком.
 *
 * Порядок строк не перемешивается: импорты, поля, подписка, тело —
 * как в обычном исходнике, который читает человек. Сборка общая для
 * модов и плагинов: различаются только части, которые сюда приходят,
 * а порядок строк и правила импортов у них совпадают.
 */
function renderClass(parts: ResolvedParts, ctx: SnippetContext): string {
  // Импорты без повторов и по алфавиту: иначе один и тот же пакет
  // оказывался бы в списке дважды — а лишний импорт ломает сборку.
  const imports = [
    ...new Set([
      ...relocatedImports(parts.imports, ctx.gameVersion),
      ...identifierImportsIfNeeded(parts, ctx.gameVersion),
    ]),
  ].sort();
  const replace = (text: string): string =>
    text
      .replaceAll("{{id}}", idExpr(ctx.gameVersion, ctx.modId, parts.id))
      .replaceAll("{{modId}}", ctx.modId)
      .replaceAll("{{basePackage}}", ctx.basePackage);

  return [
    `package ${ctx.basePackage}.snippets;`,
    "",
    ...imports.map((name) => `import ${name};`),
    "",
    `/** ${parts.title}. ${parts.description} */`,
    `@SuppressWarnings("unused")`,
    `public class ${parts.className}${parts.header} {`,
    ...parts.init.map((line) => (line === "" ? "" : replace(line))),
    ...(parts.wiring.length > 0 ? ["", ...parts.wiring.map(replace)] : []),
    ...(parts.body.length > 0 ? ["", ...parts.body.map(replace)] : []),
    "}",
    "",
  ].join("\n");
}

/** Модовая заготовка для конкретного загрузчика. */
function renderMod(spec: SnippetSpec, ctx: SnippetContext): string {
  const loader = ctx.loader as SnippetLoader;
  return renderClass(
    {
      id: spec.id,
      title: spec.title,
      description: spec.description,
      className: spec.className,
      header: spec.header[loader],
      imports: [...spec.imports, ...spec.loaderImports[loader]],
      init: spec.init[loader],
      wiring: spec.wiring[loader],
      body: spec.body[loader],
    },
    ctx,
  );
}

/** Заготовка плагина: код один для Paper, Spigot, Purpur и Folia. */
function renderPlugin(spec: PluginSnippetSpec, ctx: SnippetContext): string {
  return renderClass(
    {
      id: spec.id,
      title: spec.title,
      description: spec.description,
      className: spec.className,
      header: spec.header,
      imports: [...spec.imports, ...spec.pluginImports],
      init: spec.init,
      wiring: spec.wiring,
      body: spec.body,
    },
    ctx,
  );
}

export type SnippetContext = {
  loader: LoaderId;
  basePackage: string;
  modId: string;
  gameVersion: string;
};

/**
 * Заготовки, подходящие проекту.
 *
 * Мод получает модовые заготовки под свой загрузчик, плагин — плагинные
 * (ядро значения не имеет: код Bukkit один). Для датапака список пуст:
 * там нет Java-кода, и заготовки из классов в интерфейсе только
 * сбивали бы с толку.
 */
export function renderSnippets(ctx: SnippetContext): Snippet[] {
  if (isPluginLoader(ctx.loader)) {
    return PLUGIN_SPECS.map((spec) => ({
      id: spec.id,
      title: spec.title,
      group: spec.group,
      description: spec.description,
      className: spec.className,
      code: renderPlugin(spec, ctx),
      needsBlockstate: false,
      sourceSet: "main" as const,
    }));
  }
  if (ctx.loader !== "fabric" && ctx.loader !== "neoforge") {
    return [];
  }
  return SPECS.map((spec) => ({
    id: spec.id,
    title: spec.title,
    group: spec.group,
    description: spec.description,
    className: spec.className,
    code: renderMod(spec, ctx),
    needsBlockstate: spec.needsBlockstate === true,
    sourceSet: spec.sourceSet ?? ("main" as const),
  }));
}

/** Все заготовки модов без сборки кода: список для справки и проверок. */
export function snippetSpecs(): readonly SnippetSpec[] {
  return SPECS;
}

/** Все заготовки плагинов без сборки кода: список для справки и проверок. */
export function pluginSnippetSpecs(): readonly PluginSnippetSpec[] {
  return PLUGIN_SPECS;
}

/** Класс, регистрируемый заготовкой, — чтобы знать имя файла. */
export function snippetFileName(snippet: Snippet): string {
  return `${snippet.className}.java`;
}