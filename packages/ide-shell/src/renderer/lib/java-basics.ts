/**
 * Подсказки по основам Java для песочницы.
 *
 * Это не заготовки проекта, а справочник: код здесь — короткие примеры,
 * которые пользователь вставляет в свой файл и сразу запускает. Поэтому
 * примеры не компилируются целиком (у каждого свой контекст), но каждый
 * показывает работающую конструкцию языка.
 *
 * Данные лежат в renderer, а не в @mc-ide/generators: справочник не
 * зависит от проекта и не требует Node — незачем гонять его через IPC.
 */
export type JavaBasic = {
  id: string;
  title: string;
  /** Пояснение человеческим языком: что это и зачем. */
  note: string;
  /** Пример кода. */
  code: string;
};

export type JavaBasicGroup = {
  title: string;
  items: JavaBasic[];
};

export const JAVA_BASICS: JavaBasicGroup[] = [
  {
    title: "Типы данных",
    items: [
      {
        id: "integers",
        title: "Целые числа и их диапазоны",
        note:
          "Целые типы отличаются только размером. int хватает почти всегда; " +
          "long нужен для больших чисел, и литерал обязательно помечают буквой L. " +
          "byte: −128…127, short: −32 768…32 767, int: −2 147 483 648…2 147 483 647, " +
          "long: −9 223 372 036 854 775 808…9 223 372 036 854 775 807.",
        code: `byte small = 100;           // -128 … 127
short medium = 30_000;      // -32 768 … 32 767
int number = 2_000_000;     // -2 147 483 648 … 2 147 483 647
long big = 9_000_000_000L;  // суффикс L обязателен

number = number + 1;
System.out.println(number);`,
      },
      {
        id: "floats",
        title: "Дробные числа",
        note:
          "double — основной тип для дробей: точность около 15–16 значащих цифр. " +
          "float занимает вдвое меньше памяти, но хранит лишь 7 цифр и требует " +
          "суффикс f. Деньги в double не считают: копейки хранят в int или в BigDecimal.",
        code: `double price = 199.99;
float ratio = 0.5f;
int cents = 19_999;          // деньги — в копейках
double average = (2 + 3 + 4) / 3.0;

System.out.println(price + ratio + average);`,
      },
      {
        id: "char-boolean",
        title: "Символ и логическое значение",
        note:
          "char хранит один символ UTF-16 (код 0…65 535), а не строку: " +
          "значение пишется в одинарных кавычках. boolean принимает только " +
          "true или false и используется в условиях.",
        code: `char grade = 'A';
boolean passed = grade != 'F';
boolean adult = true;

System.out.println(grade + " " + passed + " " + adult);`,
      },
      {
        id: "strings",
        title: "Строки",
        note:
          "String — неизменяемый объект: методы возвращают новую строку, а не " +
          "меняют старую. Содержимое сравнивают через equals, а не через ==: " +
          "== у объектов сравнивает ссылки.",
        code: `String name = "Стив";
String greeting = "Привет, " + name + "!";
name = name.toUpperCase();

System.out.println(greeting);
System.out.println("Стив".equals(name));      // false: регистр другой
System.out.println("Стив".equalsIgnoreCase(name));`,
      },
      {
        id: "var",
        title: "Вывод типа через var",
        note:
          "Начиная с Java 10 тип локальной переменной можно не писать: " +
          "компилятор выведет его из правой части. var — не «любой тип», " +
          "а сокращение: после присваивания тип уже фиксирован.",
        code: `var count = 10;          // int
var title = "Java";      // String
var list = new java.util.ArrayList<String>();

count = 11;
// count = "одиннадцать"; // ошибка: тип уже int`,
      },
    ],
  },
  {
    title: "Ввод и вывод",
    items: [
      {
        id: "console-output",
        title: "Вывод в консоль",
        note:
          "println печатает строку и переводит курсор; print оставляет курсор " +
          "на той же строке — удобно для приглашений; printf подставляет " +
          "значения по формату: %s — строка, %d — целое, %f — дробное, %n — перевод строки.",
        code: `String name = "Алекс";
int age = 15;

System.out.print("Без перевода строки. ");
System.out.println("А теперь с переводом.");
System.out.printf("Имя: %s, возраст: %d%n", name, age);
System.out.printf("Рост: %.1f м%n", 1.72);`,
      },
      {
        id: "scanner",
        title: "Ввод с клавиатуры (Scanner)",
        note:
          "Когда программа запущена, поле ввода внизу консоли отправляет строку " +
          "программе. nextLine читает строку целиком, nextInt — целое, " +
          "nextDouble — дробное. После nextInt остаётся «висящий» перевод строки: " +
          "если дальше нужен nextLine, вызовите его дважды или читайте всё как строку.",
        code: `import java.util.Scanner;

Scanner scanner = new Scanner(System.in);

System.out.print("Ваше имя: ");
String name = scanner.nextLine();

System.out.print("Возраст: ");
int age = scanner.nextInt();

System.out.println("Привет, " + name + "! Через год вам будет " + (age + 1) + ".");`,
      },
      {
        id: "scanner-safe",
        title: "Безопасное чтение числа",
        note:
          "Если пользователь введёт буквы вместо числа, nextInt бросит " +
          "исключение и программа завершится. Надёжнее читать строку и " +
          "преобразовывать её через Integer.parseInt внутри try/catch.",
        code: `import java.util.Scanner;

Scanner scanner = new Scanner(System.in);
System.out.print("Введите число: ");
String line = scanner.nextLine();

try {
    int value = Integer.parseInt(line.trim());
    System.out.println("Квадрат: " + (value * value));
} catch (NumberFormatException error) {
    System.out.println("Это не число: " + line);
}`,
      },
    ],
  },
  {
    title: "Условия и циклы",
    items: [
      {
        id: "if-else",
        title: "Условия if / else",
        note:
          "Условие в скобках — логическое выражение. Сравнение чисел и символов " +
          "делается через ==, строк — через equals. Блок else выполняется, " +
          "когда условие ложно; цепочка else if проверяет варианты по порядку.",
        code: `int score = 78;

if (score >= 90) {
    System.out.println("Отлично");
} else if (score >= 70) {
    System.out.println("Хорошо");
} else if (score >= 50) {
    System.out.println("Удовлетворительно");
} else {
    System.out.println("Надо повторить");
}

String result = score >= 60 ? "сдал" : "не сдал";  // тернарный оператор
System.out.println(result);`,
      },
      {
        id: "switch",
        title: "Выбор switch",
        note:
          "Стрелочный switch (Java 14+) не проваливается в следующий case и " +
          "не требует break. Несколько значений можно перечислить через запятую. " +
          "Подходит для выбора по конкретным значениям, а не по диапазону.",
        code: `int day = 6;

switch (day) {
    case 1, 2, 3, 4, 5 -> System.out.println("Будний день");
    case 6, 7 -> System.out.println("Выходной");
    default -> System.out.println("Неизвестный день: " + day);
}

String type = switch (day) {
    case 6, 7 -> "выходной";
    default -> "рабочий";
};
System.out.println(type);`,
      },
      {
        id: "loops",
        title: "Циклы for и while",
        note:
          "for удобен, когда известно число повторов; while — когда условие " +
          "проверяется до тела; do-while выполняет тело хотя бы один раз. " +
          "break выходит из цикла, continue переходит к следующему повтору.",
        code: `for (int i = 1; i <= 5; i++) {
    if (i == 3) continue;      // пропустить тройку
    System.out.println("for: " + i);
}

int n = 3;
while (n > 0) {
    System.out.println("while: " + n);
    n--;
}

int attempt = 0;
do {
    attempt++;
} while (attempt < 1);
System.out.println("Попыток: " + attempt);`,
      },
      {
        id: "for-each",
        title: "Перебор массива и коллекции",
        note:
          "Цикл for-each перебирает элементы без индексов. Он читает элементы, " +
          "но не позволяет заменить их на лету; для изменения нужен обычный for " +
          "с индексом.",
        code: `int[] scores = {5, 4, 3, 5};
int sum = 0;

for (int score : scores) {
    sum += score;
}

double average = (double) sum / scores.length;
System.out.println("Средний балл: " + average);

for (int i = 0; i < scores.length; i++) {
    scores[i] = scores[i] * 2;
}`,
      },
    ],
  },
  {
    title: "Массивы и коллекции",
    items: [
      {
        id: "arrays",
        title: "Массивы",
        note:
          "Массив создаётся с фиксированной длиной; длина доступна в поле length " +
          "(не метод). Индексы начинаются с нуля, последний — length - 1. " +
          "Выход за границы даёт ArrayIndexOutOfBoundsException.",
        code: `int[] numbers = new int[4];       // все элементы = 0
String[] names = {"Аня", "Боря"};

numbers[0] = 10;
numbers[1] = 20;

System.out.println(numbers.length);  // 4
System.out.println(names[1]);        // Боря
System.out.println(java.util.Arrays.toString(numbers)); // [10, 20, 0, 0]`,
      },
      {
        id: "arraylist",
        title: "Список ArrayList",
        note:
          "ArrayList растёт сам: add добавляет, get читает по индексу, size " +
          "возвращает количество, remove удаляет. В угловых скобках указывают " +
          "тип элементов; примитивы заменяются обёртками (Integer, Double).",
        code: `import java.util.ArrayList;

ArrayList<String> tasks = new ArrayList<>();
tasks.add("выучить Java");
tasks.add("написать программу");
tasks.add("запустить её");

System.out.println(tasks.size());     // 3
System.out.println(tasks.get(0));
tasks.remove("написать программу");

for (String task : tasks) {
    System.out.println("- " + task);
}`,
      },
      {
        id: "hashmap",
        title: "Словарь HashMap",
        note:
          "HashMap хранит пары «ключ → значение» и ищет значение по ключу за " +
          "постоянное время. Ключи уникальны: повторный put заменит значение. " +
          "Порядок обхода не гарантируется; если нужен порядок вставки — LinkedHashMap.",
        code: `import java.util.HashMap;

HashMap<String, Integer> ages = new HashMap<>();
ages.put("Аня", 15);
ages.put("Боря", 16);
ages.put("Аня", 17);            // значение заменилось

System.out.println(ages.get("Аня"));
System.out.println(ages.containsKey("Вера"));

for (String name : ages.keySet()) {
    System.out.println(name + ": " + ages.get(name));
}`,
      },
    ],
  },
  {
    title: "Классы и методы",
    items: [
      {
        id: "methods",
        title: "Методы",
        note:
          "Метод — именованный блок кода с параметрами и результатом. static " +
          "означает, что метод принадлежит классу и вызывается без создания " +
          "объекта. void — метод ничего не возвращает. Объявления методов " +
          "вставляйте в тело класса, рядом с main, а не внутрь main.",
        code: `static int add(int a, int b) {
    return a + b;
}

static void printHello(String name) {
    System.out.println("Привет, " + name + "!");
}

public static void main(String[] args) {
    printHello("Мир");
    System.out.println(add(2, 3));
}`,
      },
      {
        id: "classes",
        title: "Свой класс: поля, конструктор, методы",
        note:
          "Класс описывает состояние (поля) и поведение (методы) объекта. " +
          "Конструктор создаёт объект и заполняет поля. private скрывает поле " +
          "от кода снаружи — это называется инкапсуляцией.",
        code: `class Player {
    private String name;
    private int health;

    Player(String name, int health) {
        this.name = name;
        this.health = health;
    }

    void damage(int amount) {
        health = Math.max(0, health - amount);
    }

    boolean isAlive() {
        return health > 0;
    }
}

// использование
Player player = new Player("Стив", 20);
player.damage(5);
System.out.println(player.isAlive());`,
      },
      {
        id: "records",
        title: "Запись record",
        note:
          "record — короткая запись неизменяемых данных: конструктор, геттеры, " +
          "equals, hashCode и toString создаются автоматически. Обращаться к " +
          "полям нужно через методы x() и y(), а не через поля напрямую.",
        code: `record Point(int x, int y) {
    int sum() {
        return x + y;
    }
}

Point point = new Point(3, 4);
System.out.println(point.x() + ", " + point.y());
System.out.println(point);        // Point[x=3, y=4]
System.out.println(point.sum());  // 7`,
      },
    ],
  },
  {
    title: "Ошибки",
    items: [
      {
        id: "try-catch",
        title: "Перехват исключений",
        note:
          "Исключение — сигнал, что операция не удалась. try содержит рискованный " +
          "код, catch обрабатывает конкретный тип ошибки, finally выполняется " +
          "всегда (например, закрывает файл).",
        code: `try {
    int result = 10 / 0;
    System.out.println(result);
} catch (ArithmeticException error) {
    System.out.println("Делить на ноль нельзя: " + error.getMessage());
} finally {
    System.out.println("Этот блок выполнится в любом случае");
}`,
      },
      {
        id: "throw",
        title: "Своя проверка и throw",
        note:
          "throw прерывает выполнение и передаёт исключение вызывающему коду. " +
          "IllegalArgumentException уместен, когда аргумент метода бессмысленен; " +
          "текст исключения должен объяснять, что именно не так.",
        code: `static int divide(int a, int b) {
    if (b == 0) {
        throw new IllegalArgumentException("Делитель не может быть нулём");
    }
    return a / b;
}

try {
    System.out.println(divide(10, 0));
} catch (IllegalArgumentException error) {
    System.out.println("Ошибка: " + error.getMessage());
}`,
      },
    ],
  },
  {
    title: "Библиотеки",
    items: [
      {
        id: "dependencies",
        title: "Подключение библиотеки",
        note:
          "Внешние библиотеки подключаются в build.gradle в блоке dependencies. " +
          "Координаты состоят из группы, имени и версии. После изменения нажмите " +
          "«Сборка»: Gradle скачает библиотеку, а компилятор и подсказки получат её классы.",
        code: `// build.gradle
dependencies {
    implementation "com.google.code.gson:gson:2.11.0"
}

// любой .java файл проекта
import com.google.gson.Gson;

record Person(String name, int age) {}

Gson gson = new Gson();
String json = gson.toJson(new Person("Аня", 15));
System.out.println(json);`,
      },
      {
        id: "stdlib",
        title: "Полезное из стандартной библиотеки",
        note:
          "Math — математика, Random — случайные числа, LocalDate — даты, " +
          "Files — чтение и запись файлов. Всё это уже входит в JDK, " +
          "подключать ничего не нужно — только import.",
        code: `import java.time.LocalDate;
import java.util.Random;

double root = Math.sqrt(144);          // 12.0
int max = Math.max(3, 9);              // 9

Random random = new Random();
int dice = random.nextInt(6) + 1;      // 1…6

LocalDate today = LocalDate.now();
System.out.println(root + " " + max + " " + dice + " " + today);`,
      },
      {
        id: "files",
        title: "Чтение и запись файла",
        note:
          "Класс Files из java.nio.file читает и пишет текст одной строкой. " +
          "Путь указывают относительно папки проекта. IOException — проверяемое " +
          "исключение: его обрабатывают через try/catch или объявляют в сигнатуре метода.",
        code: `import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

try {
    Path path = Path.of("example.txt");
    Files.writeString(path, "Первая строка\\nВторая строка");
    System.out.println(Files.readString(path));
} catch (IOException error) {
    System.out.println("Не удалось прочитать файл: " + error.getMessage());
}`,
      },
    ],
  },
];
