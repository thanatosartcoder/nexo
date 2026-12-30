//! A Windows job object: everything the core starts belongs to it and ends with the app, even after a crash.

use std::{io, mem::size_of, os::windows::io::AsRawHandle, process::Child, ptr::null};

use windows_sys::Win32::{
  Foundation::{CloseHandle, HANDLE},
  System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JobObjectExtendedLimitInformation, SetInformationJobObject, TerminateJobObject,
  },
};

pub struct Job(HANDLE);

// SAFETY: a job handle may be used from any thread.
unsafe impl Send for Job {}

impl Job {
  pub fn new() -> io::Result<Self> {
    // SAFETY: null attributes and name are valid; `info` outlives the call that reads it.
    unsafe {
      let handle = CreateJobObjectW(null(), null());
      if handle.is_null() {
        return Err(io::Error::last_os_error());
      }
      let job = Job(handle);
      let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
      info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
      let size = size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32;
      if SetInformationJobObject(handle, JobObjectExtendedLimitInformation, (&raw const info).cast(), size) == 0 {
        return Err(io::Error::last_os_error());
      }
      Ok(job)
    }
  }

  pub fn add(&self, child: &Child) -> io::Result<()> {
    // SAFETY: both handles are open.
    let ok = unsafe { AssignProcessToJobObject(self.0, child.as_raw_handle() as HANDLE) };
    if ok == 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
  }

  pub fn kill(&self) {
    // SAFETY: the handle is open.
    unsafe { TerminateJobObject(self.0, 1) };
  }
}

impl Drop for Job {
  fn drop(&mut self) {
    // SAFETY: closed once; closing it ends whatever is left inside.
    unsafe { CloseHandle(self.0) };
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::process::Command;

  #[test]
  fn closing_the_job_ends_its_processes() {
    let mut child = Command::new("ping").args(["-n", "60", "127.0.0.1"]).stdout(std::process::Stdio::null()).spawn().unwrap();
    let job = Job::new().unwrap();
    job.add(&child).unwrap();
    assert!(child.try_wait().unwrap().is_none());
    let started = std::time::Instant::now();
    drop(job);
    child.wait().unwrap(); // Windows reports code 0 for a process its job closed.
    assert!(started.elapsed().as_secs() < 30);
  }
}
