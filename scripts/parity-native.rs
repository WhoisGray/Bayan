// Offline parity probe, compiled via a temporary Cargo manifest by parity-speech.mjs.
use asr_native::{Command, Response, Worker};
use std::{env, fs, path::PathBuf, time::Duration};
fn main() {
    let a: Vec<String> = env::args().collect();
    let pcm = fs::read(&a[3]).unwrap();
    assert_eq!(pcm.len() % 4, 0);
    let samples: Vec<f32> = pcm.chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect();
    let w = Worker::spawn_pinned(PathBuf::from(&a[1]), PathBuf::from(&a[2]), 1);
    let recv = || w.responses.recv_timeout(Duration::from_secs(120)).unwrap();
    println!("ready: {:?}", recv());
    w.commands.send(Command::Start { language: "en".into(), beam: 1 }).unwrap();
    assert!(matches!(recv(), Response::Started));
    for (i, chunk) in samples.chunks(8000).enumerate() {
        w.commands.send(Command::Push(chunk.to_vec())).unwrap();
        match recv() { Response::Events(e) => println!("push {i}: {e:?}"), x => panic!("{x:?}") }
    }
    w.commands.send(Command::Finish).unwrap();
    match recv() { Response::Finished(e) => println!("finish: {e:?}"), x => panic!("{x:?}") }
    w.commands.send(Command::Shutdown).unwrap(); w.thread.join().unwrap();
}
