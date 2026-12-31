export interface MapSampleItem {
  id: string;
  fileName: string;
  labelZh: string;
  labelEn: string;
  content: string;
}

export const MAP_FILE_SAMPLES: MapSampleItem[] = [
  {
    id: "stm32-gnu-ld",
    fileName: "stm32f407_firmware.map",
    labelZh: "STM32F407 (GNU ld / GCC)",
    labelEn: "STM32F407 (GNU ld / GCC)",
    content: `Memory Configuration

Name             Origin             Length             Attributes
FLASH            0x08000000         0x00100000         xr
RAM              0x20000000         0x00020000         xrw
CCMRAM           0x10000000         0x00010000         rw

Linker script and memory map

.isr_vector      0x08000000         0x00000188
 .isr_vector     0x08000000         0x00000188 build/startup_stm32f407xx.o

.text            0x08000188         0x00024800
 .text.main      0x08000188         0x00002400 build/app/main.o
 .text.AppTask   0x08002588         0x00003800 build/app/app_task.o
 .text.HAL_UART  0x08005d88         0x00004200 build/drivers/stm32f4xx_hal_uart.o
 .text.HAL_SPI   0x08009f88         0x00002e00 build/drivers/stm32f4xx_hal_spi.o
 .text.HAL_RCC   0x0800cd88         0x00002100 build/drivers/stm32f4xx_hal_rcc.o
 .text.xTaskCreate
                 0x0800ee88         0x00005600 build/freertos/tasks.o
 .text.xQueueSend
                 0x08014488         0x00002c00 build/freertos/queue.o
 .text.lv_refr   0x08017088         0x00008400 build/lvgl/lv_refr.o
 .text.vfprintf  0x0801f488         0x00004600 lib/libc_nano.a(lib_a-vfprintf.o)
 .text.malloc    0x08023a88         0x00000f00 lib/libc_nano.a(lib_a-mallocr.o)

.rodata          0x08024988         0x00008c00
 .rodata.font_16 0x08024988         0x00005200 build/assets/font_montserrat_16.o
 .rodata.strings 0x08029b88         0x00001a00 build/app/main.o
 .rodata.crc_tbl 0x0802b588         0x00001000 build/utils/crc32.o
 .rodata.hal_cfg 0x0802c588         0x00001000 build/drivers/stm32f4xx_hal_rcc.o

.data            0x20000000         0x00001800 load address 0x0802d588
 .data.sys_cfg   0x20000000         0x00000900 build/app/main.o
 .data.uart_hdl  0x20000900         0x00000600 build/drivers/stm32f4xx_hal_uart.o
 .data.lv_state  0x20000f00         0x00000900 build/lvgl/lv_refr.o

.bss             0x20001800         0x00014800
 .bss.ucHeap     0x20001800         0x0000c000 build/freertos/heap_4.o
 .bss.fb_buf     0x2000d800         0x00005000 build/lvgl/lv_refr.o
 .bss.rx_ring    0x20012800         0x00002400 build/drivers/stm32f4xx_hal_uart.o
 .bss.telemetry  0x20014c00         0x00001400 build/app/app_task.o
`
  },
  {
    id: "keil-armclang",
    fileName: "keil_stm32f407.map",
    labelZh: "Keil MDK / ArmClang (AC6)",
    labelEn: "Keil MDK / ArmClang (AC6)",
    content: `Component: ARM Compiler 6.19 Tool: armlink

==============================================================================

Image Symbol Table

    Global Symbols

    Symbol Name                              Value     Ov Type        Size  Object(Section)

    Reset_Handler                             0x08000190   Thumb Code   136  startup_stm32f407xx.o(.text.Reset_Handler)

Memory Map of the image

  Image Entry point : 0x08000190

  Load Region LR_IROM1 (Base: 0x08000000, Size: 0x00018400, Max: 0x00100000, ABSOLUTE)
    Execution Region ER_IROM1 (Exec base: 0x08000000, Load base: 0x08000000, Size: 0x00017800, Max: 0x00100000, ABSOLUTE)

    Exec Addr    Load Addr    Size         Type   Attr      Idx    E Section Name        Object

    0x08000000   0x08000000   0x00000188   Data   RO            3    .isr_vector         startup_stm32f407xx.o
    0x08000188   0x08000188   0x00000088   Code   RO         3001    .text.Reset_Handler startup_stm32f407xx.o
    0x08000210   0x08000210   0x00004800   Code   RO         3021    .text.main          main.o
    0x08004a10   0x08004a10   0x00003c00   Code   RO         3022    .text.UART_IRQHandler uart.o
    0x08008610   0x08008610   0x00005200   Code   RO         3023    .text.Modbus_Poll   modbus.o
    0x0800d810   0x0800d810   0x00002600   Code   RO         3290  * .ARM.Collect$$$$00000000 mc_w.l(entry.o)
    0x0800fe10   0x0800fe10   0x00004200   Data   RO         3024    .rodata.const_lut   dsp_tables.o
    0x08014010   0x08014010   0x00001800   Data   RO         3025    .rodata.str1.1      main.o

    Execution Region RW_IRAM1 (Exec base: 0x20000000, Load base: 0x08015810, Size: 0x0000a800, Max: 0x00020000, ABSOLUTE)

    Exec Addr    Load Addr    Size         Type   Attr      Idx    E Section Name        Object

    0x20000000   0x08015810   0x00000c00   Data   RW         3026    .data               main.o
    0x20000c00   0x08016410   0x00000800   Data   RW         3027    .data               modbus.o
    0x20001400   -            0x00005000   Zero   RW         3028    .bss                main.o
    0x20006400   -            0x00003000   Zero   RW         3029    .bss                uart.o
    0x20009400   -            0x00001400   Zero   RW         3030    .bss                modbus.o

      Total RO  Size (Code + RO Data)                 88080 (  86.02kB)
      Total RW  Size (RW Data + ZI Data)              43008 (  42.00kB)
`
  },
  {
    id: "esp-idf",
    fileName: "esp32s3_app.map",
    labelZh: "ESP32-S3 (ESP-IDF)",
    labelEn: "ESP32-S3 (ESP-IDF)",
    content: `ESP-IDF linker map (esp32s3 xtensa)
Memory Configuration
Name             Origin             Length
FLASH            0x42000000         0x00400000
DRAM             0x3fc88000         0x00050000

Linker script and memory map
.flash.text      0x42000000         0x00048000
 .text.app_main  0x42000000         0x00006000 build/main/app_main.o
 .text.wifi_init 0x42006000         0x0001e000 lib/libesp_wifi.a(wifi_init.o)
 .text.mqtt_task 0x42024000         0x00012000 lib/libmqtt.a(mqtt_client.o)
 .text.mbedtls   0x42036000         0x00012000 lib/libmbedtls.a(ssl_tls.o)
.flash.rodata    0x42048000         0x00014000
 .rodata.certs   0x42048000         0x0000c000 build/main/root_ca.o
 .rodata.wifi    0x42054000         0x00008000 lib/libesp_wifi.a(wifi_strings.o)
.dram0.data      0x3fc88000         0x00004800 load address 0x4205c000
 .data.wifi_cfg  0x3fc88000         0x00002800 lib/libesp_wifi.a(wifi_init.o)
 .data.mqtt_cfg  0x3fc8a800         0x00002000 lib/libmqtt.a(mqtt_client.o)
.dram0.bss       0x3fc8c800         0x00018000
 .bss.lwip_pool  0x3fc8c800         0x00010000 lib/liblwip.a(memp.o)
 .bss.tls_buf    0x3fc9c800         0x00008000 lib/libmbedtls.a(ssl_tls.o)
`
  },
  {
    id: "artinchip",
    fileName: "artinchip_d13x.map",
    labelZh: "ArtInChip D13x (RISC-V)",
    labelEn: "ArtInChip D13x (RISC-V)",
    content: `ArtInChip D13x memory map
riscv64-unknown-elf-gcc
FLASH 0x10000000 0x00200000
RAM   0x20000000 0x00040000
.text 0x10000000 0x00012000 build/app/display_app.o
.text 0x10012000 0x00009000 build/bsp/aic_drv_ge.o
.rodata 0x1001b000 0x00006000 build/assets/ui_icons.o
.data 0x20000000 0x00002000 build/app/display_app.o
.bss 0x20002000 0x00010000 build/bsp/aic_drv_ge.o
.bss 0x20012000 0x00006000 build/app/display_app.o
`
  }
];
